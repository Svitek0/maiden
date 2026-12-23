import { describe, expect, test } from 'vitest';
import { AIR_DENSITY, GRAVITY } from './air.ts';
import { flowStateOf, fromWindAxes, geometryToBody } from './axes.ts';
import { magnitude } from './eigen.ts';
import type { MassProperties } from './mass.ts';
import { dampingRatio, halvingTime, type Mode, modesOf, type ModeName, period, poseAt } from './modes.ts';
import { type BodyState, linearize, type Loads, motionRates, toList } from './rigidBody.ts';
import { referenceModes } from './testdata/referenceModes.ts';
import { add, scale } from './vec3.ts';

const named = (modes: Mode[], name: ModeName): Mode => {
  const found = modes.find((mode) => mode.name === name);
  if (!found) throw new Error(`${name} is missing, there is ${modes.map((mode) => mode.name).join(', ')}`);
  return found;
};

/** An airplane given by a few derivatives, flying level along its x axis. */
function simple({ speed = 12, CL = 0.5, CD = 0.05, Cma = -0.8, Cmq = -12, CLa = 4.8, lateral = {} } = {}) {
  const { Clb, Cnb, Clp, Cnp, Clr, Cnr, CYb } = {
    ...{ Clb: -0.06, Cnb: 0.1, Clp: -0.45, Cnp: -0.03, Clr: 0.11, Cnr: -0.11, CYb: -0.3 },
    ...lateral,
  };
  const [area, chord, span] = [0.24, 0.2, 1.2];
  const pressure = (AIR_DENSITY / 2) * speed ** 2 * area;
  const body: MassProperties = {
    mass: (pressure * CL) / GRAVITY,
    centerOfGravity: [0, 0, 0],
    inertia: { xx: 0.025, yy: 0.035, zz: 0.055, xy: 0, xz: 0, yz: 0 },
  };
  const steady: BodyState = { velocity: [speed, 0, 0], rates: [0, 0, 0], roll: 0, pitch: 0 };
  const loads = ({ velocity, rates }: BodyState): Loads => {
    const state = flowStateOf(velocity, rates);
    const { alpha, beta } = state;
    const [p, q, r] = [(state.p * span) / 2, (state.q * chord) / 2, (state.r * span) / 2].map((x) => x / state.speed);
    const force = (AIR_DENSITY / 2) * state.speed ** 2 * area;
    const air = fromWindAxes({ lift: force * (CL + CLa * alpha), drag: force * CD, side: force * CYb * beta }, state);
    return {
      force: add(geometryToBody(air), [pressure * CD, 0, 0]),
      moment: [
        force * span * (Clb * beta + Clp * p + Clr * r),
        force * chord * (Cma * alpha + Cmq * q),
        force * span * (Cnb * beta + Cnp * p + Cnr * r),
      ],
    };
  };
  const rate = (state: BodyState) => motionRates(body, state, loads(state));
  return { modes: modesOf(rate, steady), rate, steady, body, pressure, speed, CL, CD };
}

describe('modes against estimates by hand', () => {
  test('a very stable airplane has the phugoid of Lanchester', () => {
    // It keeps its angle of attack, so it only trades height for speed.
    const { modes, speed, CL, CD } = simple({ Cma: -200, Cmq: 0 });
    const phugoid = named(modes, 'Phugoid');
    expect(period(phugoid)! / ((Math.PI * Math.SQRT2 * speed) / GRAVITY)).toBeCloseTo(1, 1);
    expect(dampingRatio(phugoid) / (CD / CL / Math.SQRT2)).toBeCloseTo(1, 1);
  });

  test('a small static margin makes it longer', () => {
    const { modes, speed, body } = simple({ Cma: -0.4, Cmq: -12, CD: 0.02 });
    const margin = 0.4 / 4.8;
    const damping = (12 * AIR_DENSITY * 0.24 * 0.2) / (4 * body.mass);
    const expected = ((Math.PI * Math.SQRT2 * speed) / GRAVITY) * Math.sqrt((margin + damping) / margin);
    expect(period(named(modes, 'Phugoid'))! / expected).toBeCloseTo(1, 1);
  });

  test('short period: the static margin is the spring', () => {
    const { modes, body, pressure, speed } = simple();
    const [Ma, Mq] = [-0.8, (-12 * 0.2) / 2 / speed].map((c) => (c * pressure * 0.2) / body.inertia.yy);
    const lift = (4.8 * pressure) / (body.mass * speed);
    const { value } = named(modes, 'Short period');
    expect(magnitude(value) / Math.sqrt(-Ma - Mq * lift)).toBeCloseTo(1, 1);
    expect(value.re / (-(lift - Mq) / 2)).toBeCloseTo(1, 1);
  });

  test('roll: the wing damps itself', () => {
    const { modes, body, pressure, speed } = simple();
    const Lp = (-0.45 * 1.2 * pressure * 1.2) / 2 / speed / body.inertia.xx;
    expect(named(modes, 'Roll').value.re / Lp).toBeCloseTo(1, 1);
  });

  test('the spiral changes sign where Clb Cnr = Clr Cnb', () => {
    const spiral = (Clb: number) => named(simple({ lateral: { Clb } }).modes, 'Spiral').value.re;
    const neutral = (0.11 * 0.1) / -0.11;
    expect(spiral(neutral * 1.05)).toBeLessThan(0);
    expect(spiral(neutral * 0.95)).toBeGreaterThan(0);
  });
});

/** Values that SPEC.md gives for the strip model. They only check the order of magnitude. */
test('the reference airplane moves roughly as SPEC.md expects', () => {
  const modes = referenceModes();
  const between = (value: number, low: number, high: number) => {
    expect(value).toBeGreaterThan(low);
    expect(value).toBeLessThan(high);
  };
  between(period(named(modes, 'Short period'))!, 0.5, 1); // 0.7 s
  expect(dampingRatio(named(modes, 'Short period'))).toBeGreaterThan(0.6);
  between(period(named(modes, 'Phugoid'))!, 8, 12); // 10 s
  between(dampingRatio(named(modes, 'Phugoid')), 0.05, 0.3); // 0.2
  between(period(named(modes, 'Dutch roll'))!, 0.75, 1.05); // 0.9 s
  between(dampingRatio(named(modes, 'Dutch roll')), 0.15, 0.25); // 0.2
  between(halvingTime(named(modes, 'Roll')), 0.01, 0.04); // 0.02 s
  expect(named(modes, 'Spiral').value.re).toBeGreaterThan(0);
  between(halvingTime(named(modes, 'Spiral')), 8, 50); // 25 s
});

describe('modes against a simulation', () => {
  /** Integrates the full equations, which know nothing about eigenvalues. */
  function simulate(rate: (state: BodyState) => BodyState, start: BodyState, seconds: number): BodyState {
    const mix = (a: BodyState, b: BodyState, k: number): BodyState => ({
      velocity: add(a.velocity, scale(b.velocity, k)),
      rates: add(a.rates, scale(b.rates, k)),
      roll: a.roll + k * b.roll,
      pitch: a.pitch + k * b.pitch,
    });
    const steps = Math.ceil(seconds * 500);
    const dt = seconds / steps;
    let state = start;
    for (let i = 0; i < steps; i++) {
      const k1 = rate(state);
      const k2 = rate(mix(state, k1, dt / 2));
      const k3 = rate(mix(state, k2, dt / 2));
      const k4 = rate(mix(state, k3, dt));
      state = [k1, k2, k2, k3, k3, k4].reduce((sum, k) => mix(sum, k, dt / 6), state);
    }
    return state;
  }

  test.each(['Short period', 'Phugoid', 'Roll', 'Dutch roll', 'Spiral'] as const)('%s', (name) => {
    const { modes, rate, steady, speed } = simple();
    const mode = named(modes, name);
    const size = 1e-3;
    /** Small state that belongs to the pose of the mode. The derivative of the way gives the velocity. */
    const stateAt = (time: number): BodyState => {
      const step = 1e-5;
      const [before, now, after] = [time - step, time, time + step].map((t) => poseAt(mode, size, t));
      const change = (key: keyof typeof now) => (after[key] - before[key]) / (2 * step);
      const alpha = now.pitch - change('up') / speed;
      return {
        velocity: [speed + change('forward'), sideslip(time), speed * alpha],
        rates: [change('roll'), change('pitch'), change('yaw')],
        roll: now.roll,
        pitch: now.pitch,
      };
    };
    // The pose does not hold the sideslip. The yawing moment gives it back.
    const matrix = linearize(rate, steady);
    const sideslip = (time: number) => {
      const step = 1e-4;
      const yawRate = (t: number) => (poseAt(mode, size, t + 1e-4).yaw - poseAt(mode, size, t - 1e-4).yaw) / 2e-4;
      const [, v, p, r] = matrix[6].slice(3);
      const rollRate = (poseAt(mode, size, time + step).roll - poseAt(mode, size, time - step).roll) / (2 * step);
      const acceleration = (yawRate(time + step) - yawRate(time - step)) / (2 * step);
      return (acceleration - p * rollRate - r * yawRate(time)) / v;
    };
    const seconds = Math.min(period(mode) ?? Infinity, 1.5 * halvingTime(mode));
    const [expected, reached, start] = [stateAt(seconds), simulate(rate, stateAt(0), seconds), steady].map(toList);
    const largest = Math.max(...expected.map((value, i) => Math.abs(value - start[i])));
    reached.forEach((value, i) => expect(Math.abs(value - expected[i]) / largest).toBeLessThan(0.02));
  });
});

describe('unusual airplanes', () => {
  const names = (options: Parameters<typeof simple>[0]) => simple(options).modes.map(({ name }) => name);

  test('unstable in pitch: the nose runs away', () => {
    const { modes } = simple({ Cma: 0.5 });
    expect(modes.map(({ name }) => name)).toEqual(['Pitch divergence', 'Roll', 'Dutch roll', 'Spiral']);
    expect(modes[0].value.re).toBeGreaterThan(0);
    expect(period(modes[0])).toBeNull();
  });

  test('hardly stable: the short period stops swinging but is still there', () => {
    const { modes } = simple({ Cma: -0.02 });
    expect(period(named(modes, 'Short period'))).toBeNull();
    expect(named(modes, 'Short period').value.re).toBeLessThan(0);
  });

  test('without a fin the tail comes forward', () => {
    expect(names({ lateral: { Cnb: -0.05, Cnr: -0.01 } })).toContain('Yaw divergence');
  });
});

describe('pose', () => {
  test('starts at the peak of the largest angle and shrinks to a half when it should', () => {
    const roll = named(simple().modes, 'Roll');
    expect(poseAt(roll, 0.5, 0).roll).toBeCloseTo(0.5, 12);
    expect(poseAt(roll, 0.5, halvingTime(roll)).roll).toBeCloseTo(0.25, 12);
  });

  test('phugoid: highest a quarter of a period after the nose is up, fastest at the bottom', () => {
    const phugoid = named(simple().modes, 'Phugoid');
    const quarter = period(phugoid)! / 4;
    const [up, down] = [1, 3].map((n) => poseAt(phugoid, 0.1, n * quarter));
    expect(up.up).toBeGreaterThan(0);
    expect(down.up).toBeLessThan(0);
    const speedAt = (t: number) => poseAt(phugoid, 0.1, t + 0.01).forward - poseAt(phugoid, 0.1, t - 0.01).forward;
    expect(speedAt(quarter)).toBeLessThan(0);
    expect(speedAt(3 * quarter)).toBeGreaterThan(0);
  });

  test('growing spiral: banks right and turns right', () => {
    const { yaw, roll } = poseAt(named(simple().modes, 'Spiral'), 1, 0);
    expect(yaw).toBeCloseTo(1, 12);
    expect(roll).toBeGreaterThan(0.02);
  });
});
