import { describe, expect, test } from 'vitest';
import { AIR_DENSITY } from './air.ts';
import { bodyToGeometry, type FlowState, flowStateOf, geometryToBody, toWindAxes } from './axes.ts';
import type { Design } from './design.ts';
import { toAirplane, toComponents } from './designModel.ts';
import { massProperties } from './mass.ts';
import { createStripModel, createStripResult, evaluateStrips, settle, type StripFlow, type StripModel } from './strips.ts';
import { flyingWing, glider, templates, trainer } from './templates.ts';
import { degToRad } from './units.ts';
import type { Vec3 } from './vec3.ts';
import { createVlm, type Deflections, evaluateVlm } from './vlm.ts';

const SPEED = 12;
const LEVEL: FlowState = { speed: SPEED, alpha: 0.05, beta: 0, p: 0, q: 0, r: 0 };
const centerOf = (design: Design) => massProperties(toComponents(design)).centerOfGravity;

function flowOf(design: Design, { speed, alpha, beta, p, q, r }: FlowState, deflections: Deflections = {}): StripFlow {
  const air: Vec3 = [Math.cos(alpha) * Math.cos(beta), -Math.sin(beta), Math.sin(alpha) * Math.cos(beta)];
  return {
    velocity: geometryToBody([-speed * air[0], -speed * air[1], -speed * air[2]]),
    rates: [p, q, r],
    centerOfGravity: centerOf(design),
    deflections,
  };
}

/** Coefficients of the strips, to compare with evaluateVlm. */
function coefficients(design: Design, model: StripModel, state: FlowState, deflections: Deflections = {}) {
  const flow = flowOf(design, state, deflections);
  const { loads } = settle(model, flow, createStripResult(model));
  const { lift, drag, side } = toWindAxes(bodyToGeometry(loads.force), flowStateOf(flow.velocity, [0, 0, 0]));
  const { area, chord, span } = model.reference;
  const force = (AIR_DENSITY / 2) * state.speed ** 2 * area;
  const [roll, pitch, yaw] = loads.moment;
  return { CL: lift / force, CDi: drag / force, CY: side / force, Cl: roll / force / span, Cm: pitch / force / chord, Cn: yaw / force / span };
}

/** Strips without friction, which is what the VLM knows. */
function ideal(design: Design): StripModel {
  const model = createStripModel(design, { airfoils: 'mean-line' });
  for (const { cd } of model.polars) cd.fill(0);
  return model;
}

describe('strips against the VLM', () => {
  test('with the same lattice both give the same lift, side force, rolling and induced drag', () => {
    for (const design of templates) {
      const strips = ideal(design);
      const vlm = createVlm(toAirplane(design), { spanwise: design.tail ? [14, 5, 5] : [14, 5], chordwise: 1 });
      type Key = 'CL' | 'CY' | 'Cl';
      const check = (key: Key, change: Partial<FlowState>, deflections: Deflections = {}) => {
        const both = [
          (state: FlowState, d?: Deflections) => coefficients(design, strips, state, d)[key],
          (state: FlowState, d?: Deflections) => evaluateVlm(vlm, state, centerOf(design), d)[key],
        ].map((read) => read({ ...LEVEL, ...change }, deflections) - read(LEVEL));
        expect(both[0] / both[1], `${design.name} ${key} ${JSON.stringify({ ...change, ...deflections })}`).toBeCloseTo(1, 1.7); // 1 %
      };
      check('CL', { alpha: 0.06 });
      check('CL', { q: 0.3 });
      check('CL', {}, { elevator: 0.02 });
      check('CY', { beta: 0.02 });
      check('Cl', { beta: 0.02 });
      check('Cl', { p: 0.3 });
      check('Cl', { r: 0.3 });
      check('Cl', {}, { aileron: 0.02 });
      const state = { ...LEVEL, alpha: 0.12 };
      const drag = coefficients(design, strips, state).CDi / evaluateVlm(vlm, state, centerOf(design)).CDi;
      expect(Math.abs(drag - 1), `${design.name} drag`).toBeLessThan(0.03);
    }
  });

  test('a mirrored flight gives mirrored loads, also with stalled strips', () => {
    const model = createStripModel(trainer);
    for (const alpha of [0.05, 0.3]) {
      const state = { ...LEVEL, alpha, beta: 0.1, p: 1.5, q: 0.8, r: 0.6 };
      const a = coefficients(trainer, model, state, { aileron: 0.2, elevator: -0.1, rudder: 0.15 });
      const mirrored = { ...state, beta: -0.1, p: -1.5, r: -0.6 };
      const b = coefficients(trainer, model, mirrored, { aileron: -0.2, elevator: -0.1, rudder: -0.15 });
      for (const key of ['CL', 'CDi', 'Cm'] as const) expect(b[key]).toBeCloseTo(a[key], 6);
      for (const key of ['CY', 'Cl', 'Cn'] as const) expect(b[key]).toBeCloseTo(-a[key], 6);
    }
  });
});

describe('controls against airfoils really bent in NeuralFoil', () => {
  // Measured on four airfoils, the numbers are in docs/notes.md.
  const rolling = (design: Design, degrees: number, alpha = 0) =>
    coefficients(design, createStripModel(design, { airfoils: 'mean-line' }), { ...LEVEL, alpha }, { aileron: degToRad(degrees) });

  test('a big deflection does less per degree', () => {
    const perDegree = (degrees: number) => rolling(trainer, degrees).Cl / degrees;
    // Mean of the four airfoils at Re 250 000. They differ from each other by more than this limit.
    for (const [degrees, measured] of [[10, 0.945], [15, 0.87], [25, 0.745]]) {
      expect(Math.abs(perDegree(degrees) / perDegree(5) - measured), `${degrees}`).toBeLessThan(0.035);
    }
  });

  // A long wing with a flap along the whole span behaves like the airfoil.
  const wing = { ...glider.wing, span: 6, rootChord: 0.2, tipChord: 0.2, twist: 0, dihedral: 0, sweep: 0 };
  const flapped: Design = {
    ...glider,
    tail: null,
    fin: null,
    wing: { ...wing, aileron: { hinge: 0.75, from: 0, to: 1 } },
  };

  test('it costs drag with its square', () => {
    const design: Design = { ...flapped, wing: { ...flapped.wing, airfoil: 'naca0009' } };
    const model = ideal(design);
    for (const degrees of [10, 20]) {
      const at = (alpha: number) => coefficients(design, model, { ...LEVEL, alpha }, { elevator: degToRad(degrees) });
      // Without lift there is no induced drag, so only the drag of the flap is left.
      let [low, high] = [-0.3, 0];
      for (let i = 0; i < 20; i++) {
        const middle = (low + high) / 2;
        if (at(middle).CL > 0) high = middle;
        else low = middle;
      }
      const { CL, CDi } = at(low);
      expect(Math.abs(CL)).toBeLessThan(0.001);
      expect(CDi / degToRad(degrees) ** 2, `${degrees}`).toBeCloseTo(0.2, 2);
    }
  });

  test('the highest lift grows by 40 % of what the shifted curve promises', () => {
    const model = createStripModel(flapped);
    const most = (elevator: number) => {
      const lift = Array.from(
        { length: 40 },
        (_, i) => coefficients(flapped, model, { ...LEVEL, alpha: degToRad(4 + i / 3) }, { elevator }).CL,
      );
      return Math.max(...lift);
    };
    const deflection = degToRad(5);
    const turn = Math.max(...model.controlTurn) * (deflection / (1 + (5 / 46.5) ** 1.5));
    const gain = (most(deflection) - most(0)) / (2 * Math.PI * turn);
    expect(gain).toBeGreaterThan(0.33);
    expect(gain).toBeLessThan(0.5);
  });
});

describe('stall', () => {
  const stallAt = (design: Design, alpha: number, deflections: Deflections = {}, change: Partial<FlowState> = {}) => {
    const model = createStripModel(design);
    const result = createStripResult(model);
    settle(model, flowOf(design, { ...LEVEL, speed: 8, alpha, ...change }, deflections), result);
    return { left: result.stall.slice(0, 14), right: result.stall.slice(14, 28) };
  };

  test('lift grows up to the stall and then falls, while drag keeps growing', () => {
    const model = createStripModel(trainer);
    const at = (degrees: number) => coefficients(trainer, model, { ...LEVEL, alpha: (degrees * Math.PI) / 180 });
    expect(at(8).CL).toBeGreaterThan(at(4).CL);
    const most = Math.max(...[10, 11, 12, 13, 14, 15, 16].map((degrees) => at(degrees).CL));
    expect(at(22).CL).toBeLessThan(0.9 * most);
    expect(at(22).CDi).toBeGreaterThan(2 * at(10).CDi);
  });

  test('an aileron that goes down stalls its own tip first', () => {
    // Positive aileron rolls right, so the left one goes down and its strips are closer to the stall.
    const { left, right } = stallAt(glider, degToRad(12), { aileron: degToRad(20) });
    expect(Math.max(...left)).toBeGreaterThan(0.5);
    expect(Math.max(...right)).toBeLessThan(0.05);
  });

  test('the wing that goes down in a roll near the stall is the one that stalls', () => {
    const { left, right } = stallAt(trainer, degToRad(16), {}, { p: 3 });
    const middleOfHalf = (stall: Float64Array) => stall[7];
    expect(middleOfHalf(right)).toBeGreaterThan(middleOfHalf(left) + 0.3);
  });

  test('a rectangular wing stalls from its middle and the stall spreads without a saw', () => {
    const { right } = stallAt(trainer, degToRad(18)); // from root to tip
    expect(right[0]).toBeGreaterThan(0.5);
    expect(right[13]).toBeLessThan(0.05);
    for (let k = 1; k < right.length; k++) expect(right[k], `strip ${k}`).toBeLessThan(right[k - 1] + 0.02);
  });

  test('washout keeps the tips of the flying wing attached when its middle stalls', () => {
    const { right } = stallAt(flyingWing, degToRad(20));
    expect(Math.max(...right.slice(0, 5))).toBeGreaterThan(0.3);
    expect(right[13]).toBeLessThan(0.05);
  });
});

test('the circulation settles from any start, also past the stall', () => {
  const model = createStripModel(glider);
  const result = createStripResult(model);
  for (const alpha of [0.05, 0.2, 0.25, 0.35, 0.8, 1.5]) {
    const flow = flowOf(glider, { ...LEVEL, alpha });
    const calm = settle(model, flow, result);
    const disturbed = settle(model, flow, result, calm.circulation.map((value, k) => value + (k % 2 ? 0.5 : -0.5)));
    const [a, b] = [calm, disturbed].map(({ loads }) => Math.hypot(...loads.force));
    expect(Math.abs(b / a - 1), `alpha ${alpha}`).toBeLessThan(alpha < 0.5 ? 1e-5 : 1e-3); // square to the air it settles slowly
  }
});

test('a gust from below lifts the airplane as much as the same angle of attack', () => {
  const model = createStripModel(trainer);
  const result = createStripResult(model);
  const calm = settle(model, flowOf(trainer, { ...LEVEL, alpha: 0 }), result).loads;
  const flow = flowOf(trainer, { ...LEVEL, alpha: 0 });
  const gust = { center: [0, 0, 0.6] as Vec3, perX: [0, 0, 0] as Vec3, perY: [0, 0, 0] as Vec3 };
  const lifted = settle(model, { ...flow, gust }, result).loads;
  const climbing = settle(model, { ...flow, velocity: [SPEED, 0, 0.6] }, result).loads;
  expect(lifted.force[2]).toBeLessThan(calm.force[2]); // up is negative in body axes
  expect(lifted.force[2]).toBeCloseTo(climbing.force[2], 10);
  // Air that rises only under the right wing rolls the airplane to the left, like rolling to the right does.
  const uneven = settle(model, { ...flow, gust: { ...gust, center: [0, 0, 0], perY: [0, 0, 0.5] } }, result).loads;
  const rolling = settle(model, { ...flow, rates: [0.5, 0, 0] }, result).loads;
  expect(uneven.moment[0]).toBeLessThan(0);
  expect(uneven.moment[0] / rolling.moment[0]).toBeCloseTo(1, 1);
});

test('the strips are fast enough for many flights at once', () => {
  const model = createStripModel(trainer);
  const result = createStripResult(model);
  const flow = flowOf(trainer, LEVEL);
  const { circulation } = settle(model, flow, result);
  const start = Date.now();
  for (let i = 0; i < 2000; i++) evaluateStrips(model, circulation, flow, result);
  // About 10 microseconds each. The limit only catches a slip that makes it many times slower.
  expect(Date.now() - start).toBeLessThan(200);
});
