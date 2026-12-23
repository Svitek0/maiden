import { describe, expect, test } from 'vitest';
import type { Airplane, LiftingSurface } from './airplane.ts';
import type { FlowState } from './axes.ts';
import { toAirplane } from './designModel.ts';
import type { MeanLine } from './meanLine.ts';
import type { MeshOptions } from './mesh.ts';
import { aerobat, flyingWing, glider } from './templates.ts';
import { bentPlateLift } from './testdata/bentPlate.ts';
import { controlEffect } from './testdata/controlEffect.ts';
import { nacaMeanLine } from './testdata/nacaMeanLine.ts';
import { referenceAirplane } from './testdata/referenceAirplane.ts';
import reference from './testdata/vlm-reference.json';
import { degToRad, radToDeg } from './units.ts';
import type { Vec3 } from './vec3.ts';
import { createVlm, evaluateVlm, type VlmResult } from './vlm.ts';

const level: FlowState = { speed: 13, alpha: 0, beta: 0, p: 0, q: 0, r: 0 };
const cg: Vec3 = [0.06, 0, 0];
const mesh: MeshOptions = { spanwise: 12, chordwise: 4 };

const run = (airplane: Airplane, state: Partial<FlowState> = {}, options = mesh): VlmResult =>
  evaluateVlm(createVlm(airplane, options), { ...level, ...state }, cg);

/** One straight surface from tip to tip with chord 1, not mirrored. */
function plainWing(aspectRatio: number, incidence: [number, number] = [0, 0], meanLine?: MeanLine): Airplane {
  const tip = (side: number, angle: number) => ({
    leadingEdge: [0, (side * aspectRatio) / 2, 0] as Vec3,
    chord: 1,
    incidence: angle,
    meanLine,
  });
  return {
    surfaces: [{ name: 'Wing', mirrored: false, sections: [tip(-1, incidence[0]), tip(1, incidence[1])] }],
    reference: { area: aspectRatio, chord: 1, span: aspectRatio },
  };
}

const liftSlope = (airplane: Airplane, options = mesh) => run(airplane, { alpha: 1e-4 }, options).CL / 1e-4;
const spanEfficiency = ({ CL, CDi }: VlmResult, aspectRatio: number) => CL ** 2 / (Math.PI * aspectRatio * CDi);
const relativeError = (actual: number, expected: number) => Math.abs(actual / expected - 1);

describe('vlm against theory', () => {
  test('one horseshoe gives the lift slope derived by hand in docs/notes.md', () => {
    for (const aspectRatio of [2, 6, 20]) {
      const byHand = (2 * Math.PI * aspectRatio) / (1 + Math.sqrt(1 + aspectRatio ** 2));
      const solved = liftSlope(plainWing(aspectRatio), { spanwise: 1, chordwise: 1 });
      expect(relativeError(solved, byHand)).toBeLessThan(1e-7);
    }
  });

  test('aspect ratio 6: lift slope about 4.28 from SPEC.md, and the converged AeroSandbox value', () => {
    const slope = liftSlope(plainWing(6));
    expect(relativeError(slope, 4.28)).toBeLessThan(0.02);
    expect(relativeError(slope, reference.convergedWing.CLa)).toBeLessThan(0.002);
  });

  test('a loaded swept wing in sideslip and roll matches the converged AeroSandbox values', () => {
    const wing: LiftingSurface = {
      name: 'Wing',
      mirrored: true,
      sections: [
        { leadingEdge: [0, 0, 0], chord: 0.25, incidence: 0 },
        { leadingEdge: [0.6 * Math.tan(degToRad(30)), 0.6, 0.6 * Math.tan(degToRad(10))], chord: 0.15, incidence: 0 },
      ],
    };
    const model = createVlm({ ...referenceAirplane, surfaces: [wing] }, mesh);
    const state = { ...level, alpha: degToRad(5), beta: degToRad(5), p: (0.05 * 2 * 13) / 1.2 };
    const { CL, CY, Cl, Cm, Cn } = evaluateVlm(model, state, [0.2, 0, 0]);
    const expected = reference.convergedSweptWing;
    expect(relativeError(CL, expected.CL)).toBeLessThan(0.005);
    expect(relativeError(Cl, expected.Cl)).toBeLessThan(0.005);
    expect(relativeError(CY, expected.CY)).toBeLessThan(0.01);
    // Yaw comes from the uneven induced drag. It is small and needs more strips to settle.
    expect(relativeError(Cn, expected.Cn)).toBeLessThan(0.06);
    // Close to zero, so compare where the lift acts: within 0.2 % of the chord.
    expect(Math.abs((Cm - expected.Cm) / CL)).toBeLessThan(0.002);
  });

  test('a flap and ailerons match the converged AeroSandbox values', () => {
    const flap = controlEffect({ name: 'flap', hinge: 0.75, from: 0, to: 1 }, mesh);
    const aileron = controlEffect({ name: 'aileron', hinge: 0.75, from: 0.6, to: 1, opposite: true }, mesh);
    const { flapCL, flapCm, aileronCl } = reference.convergedControls;
    expect(relativeError(flap.CL, flapCL)).toBeLessThan(0.01);
    expect(relativeError(flap.Cm, flapCm)).toBeLessThan(0.01);
    expect(relativeError(aileron.Cl, aileronCl)).toBeLessThan(0.01);
    expect(Math.abs(aileron.CL)).toBeLessThan(1e-9);
  });

  test('the lift slope approaches 2 pi for a very slender wing', () => {
    const slopes = [6, 20, 100, 1000].map((aspectRatio) => liftSlope(plainWing(aspectRatio)));
    for (let i = 1; i < slopes.length; i++) expect(slopes[i]).toBeGreaterThan(slopes[i - 1]);
    expect(slopes.at(-1)!).toBeLessThan(2 * Math.PI);
    expect(relativeError(slopes.at(-1)!, 2 * Math.PI)).toBeLessThan(0.005);
  });

  test('camber matches thin airfoil theory for NACA 2412', () => {
    // Thin airfoil theory: zero lift at -2.077 deg, moment about the quarter chord -0.0531.
    const wing = plainWing(1e4, [0, 0], nacaMeanLine(0.02, 0.4));
    for (const chordwise of [2, 4, 8]) {
      const options = { spanwise: 4, chordwise };
      const { CL, Cm } = evaluateVlm(createVlm(wing, options), level, [0.25, 0, 0]);
      expect(radToDeg(-CL / liftSlope(plainWing(1e4), options))).toBeCloseTo(-2.077, 2);
      expect(Cm).toBeCloseTo(-0.0531, 4);
    }
  });

  test('induced drag of a flat wing never beats the elliptic minimum, not even on a coarse mesh', () => {
    for (const spanwise of [4, 8, 16, 32]) {
      const efficiency = spanEfficiency(run(plainWing(6), { alpha: 0.05 }, { spanwise, chordwise: 4 }), 6);
      expect(efficiency).toBeGreaterThan(0.95);
      expect(efficiency).toBeLessThan(1);
    }
  });

  test('an elliptic wing comes close to the minimum', () => {
    const sections = Array.from({ length: 25 }, (_, i) => {
      const angle = (Math.PI * i) / 24;
      const chord = Math.max(Math.sin(angle), 1e-3);
      return { leadingEdge: [-chord / 4, -4 * Math.cos(angle), 0] as Vec3, chord, incidence: 0 };
    });
    const wing: Airplane = {
      surfaces: [{ name: 'Wing', mirrored: false, sections }],
      reference: { area: 2 * Math.PI, chord: 1, span: 8 },
    };
    const efficiency = spanEfficiency(run(wing, { alpha: 0.05 }, { spanwise: 24, chordwise: 4 }), 64 / (2 * Math.PI));
    expect(efficiency).toBeGreaterThan(0.99);
    expect(efficiency).toBeLessThan(1.0001);
  });
});

describe('vlm against itself', () => {
  test('setting the wing at an angle is the same as flying it at that angle', () => {
    const angle = degToRad(2);
    const set = run(plainWing(6, [angle, angle]));
    const flown = run(plainWing(6), { alpha: angle });
    expect(relativeError(set.CL, flown.CL)).toBeLessThan(0.002);
    expect(relativeError(set.CDi, flown.CDi)).toBeLessThan(0.005);
  });

  test('it does not matter whether the wing, its control or the wind is turned, at any angle', () => {
    // Exact for the circulation. The lift differs a little, because the wake follows the x axis
    // and not the wind: by sin(angle) * CL / (pi * aspect ratio), 0.7 % here.
    const angle = degToRad(10);
    const [surface] = plainWing(6).surfaces;
    const controls = [{ name: 'all', hinge: 0, from: 0, to: 1 }];
    const model = createVlm({ ...plainWing(6), surfaces: [{ ...surface, controls }] }, mesh);
    const flown = run(plainWing(6), { alpha: angle }).circulation;
    const set = run(plainWing(6, [angle, angle])).circulation;
    const deflected = evaluateVlm(model, level, cg, { all: angle }).circulation;
    flown.forEach((circulation, i) => {
      expect(relativeError(set[i], circulation)).toBeLessThan(1e-9);
      expect(relativeError(deflected[i], circulation)).toBeLessThan(1e-9);
    });
  });

  test('a control over the whole chord is the same as setting the surface at an angle', () => {
    const angle = degToRad(3);
    const [surface] = plainWing(6).surfaces;
    const control = { name: 'all', hinge: 0, from: 0, to: 1 };
    const model = createVlm({ ...plainWing(6), surfaces: [{ ...surface, controls: [control] }] }, mesh);
    const deflected = evaluateVlm(model, level, cg, { all: angle });
    const set = run(plainWing(6, [angle, angle]));
    for (const key of ['CL', 'Cm', 'CDi'] as const) {
      expect(relativeError(deflected[key], set[key]), key).toBeLessThan(0.005);
    }
  });

  test('ailerons over the whole wing are the same as setting the halves against each other', () => {
    const angle = 0.05;
    const half = (inner: number, outer: number, incidence: number): LiftingSurface['sections'] =>
      [inner, outer].map((y) => ({ leadingEdge: [0, y, 0] as Vec3, chord: 1, incidence }));
    const base = { reference: { area: 6, chord: 1, span: 6 } };
    const control = { name: 'aileron', hinge: 0, from: 0, to: 1, opposite: true };
    const model = createVlm(
      { ...base, surfaces: [{ name: 'Wing', mirrored: true, sections: half(0, 3, 0), controls: [control] }] },
      mesh,
    );
    const split = run({
      ...base,
      surfaces: [
        { name: 'Left', mirrored: false, sections: half(-3, 0, angle) },
        { name: 'Right', mirrored: false, sections: half(0, 3, -angle) },
      ],
    });
    const deflected = evaluateVlm(model, level, cg, { aileron: angle });
    expect(deflected.Cl).toBeGreaterThan(0);
    expect(relativeError(deflected.Cl, split.Cl)).toBeLessThan(0.005);
  });

  test('flap lift and moment match thin airfoil theory on any mesh', () => {
    const angle = 1e-3;
    const cases = [
      { hinge: 0.7, chordwise: 4 },
      { hinge: 0.75, chordwise: 4 },
      { hinge: 0.8, chordwise: 4 },
      { hinge: 0.7, chordwise: 6 },
      { hinge: 0.6, chordwise: 5 },
    ];
    for (const { hinge, chordwise } of cases) {
      const [surface] = plainWing(1e4).surfaces;
      const flap = { name: 'flap', hinge, from: 0, to: 1 };
      const wing = { ...plainWing(1e4), surfaces: [{ ...surface, controls: [flap] }] };
      const model = createVlm(wing, { spanwise: 3, chordwise });
      const { CL, Cm } = evaluateVlm(model, level, [0.25, 0, 0], { flap: angle });
      const theta = Math.acos(1 - 2 * hinge);
      expect(relativeError(CL / angle, 2 * (Math.PI - theta + Math.sin(theta)))).toBeLessThan(0.002);
      expect(relativeError(Cm / angle, (-Math.sin(theta) * (1 - Math.cos(theta))) / 2)).toBeLessThan(0.002);
    }
  });

  test('a flap turned far down lifts like a really bent plate', () => {
    const [surface] = plainWing(1e4).surfaces;
    const controls = [{ name: 'flap', hinge: 0.7, from: 0, to: 1 }];
    const model = createVlm({ ...plainWing(1e4), surfaces: [{ ...surface, controls }] }, { spanwise: 3, chordwise: 4 });
    const theta = Math.acos(1 - 2 * 0.7);
    expect(relativeError(bentPlateLift(0.7, 1e-3) / 1e-3, 2 * (Math.PI - theta + Math.sin(theta)))).toBeLessThan(0.002);
    for (const degrees of [-20, 10, 20]) {
      const flap = degToRad(degrees);
      expect(relativeError(evaluateVlm(model, level, cg, { flap }).CL, bentPlateLift(0.7, flap)), `${degrees}`).toBeLessThan(0.01);
    }
  });

  test('rejects a deflection of a control that does not exist', () => {
    expect(() => evaluateVlm(createVlm(plainWing(6), mesh), level, cg, { rudder: 0.1 })).toThrow('Unknown control');
  });

  test('rolling is the same as a linear twist', () => {
    // At y the wing going down meets air at the angle p*y/V.
    const tipAngle = 0.05;
    const p = (tipAngle * level.speed) / 3;
    const rolling = run(plainWing(6), { p });
    const twisted = run(plainWing(6, [-Math.atan(tipAngle), Math.atan(tipAngle)]));
    expect(rolling.Cl).toBeLessThan(0); // the wing resists rolling
    expect(relativeError(rolling.Cl, twisted.Cl)).toBeLessThan(0.002);
  });

  test('a symmetric airplane in symmetric flow has no side force, roll or yaw', () => {
    const { CY, Cl, Cn, CL } = run(referenceAirplane, { alpha: 0.05, q: 1 });
    expect(CL).toBeGreaterThan(0.3);
    for (const value of [CY, Cl, Cn]) expect(Math.abs(value)).toBeLessThan(1e-12);
  });

  test('a mirrored airplane in mirrored flow gives mirrored results', () => {
    // Wing with a twisted right half and a fin off the center line: nothing cancels by itself.
    const lopsided: LiftingSurface[] = [
      {
        name: 'Wing',
        mirrored: false,
        sections: [
          { leadingEdge: [0.05, -0.6, 0.06], chord: 0.15, incidence: 0 },
          { leadingEdge: [0, 0, 0], chord: 0.2, incidence: 0.03 },
          { leadingEdge: [0.02, 0.7, 0.03], chord: 0.17, incidence: 0.06 },
        ],
      },
      {
        name: 'Fin',
        mirrored: false,
        sections: [
          { leadingEdge: [0.6, 0.1, 0], chord: 0.13, incidence: 0.02 },
          { leadingEdge: [0.64, 0.12, 0.15], chord: 0.09, incidence: 0.02 },
        ],
      },
    ];
    const mirrored = lopsided.map((surface) => ({
      ...surface,
      sections: surface.sections
        .map((s) => ({ ...s, leadingEdge: [s.leadingEdge[0], -s.leadingEdge[1], s.leadingEdge[2]] as Vec3 }))
        .reverse(),
    }));
    const state = { alpha: 0.04, beta: 0.07, p: 1.5, q: 0.8, r: 0.6 };
    const a = run({ ...referenceAirplane, surfaces: lopsided }, state);
    const b = run({ ...referenceAirplane, surfaces: mirrored }, { ...state, beta: -0.07, p: -1.5, r: -0.6 });
    for (const key of ['CL', 'CDi', 'Cm'] as const) expect(b[key]).toBeCloseTo(a[key], 10);
    for (const key of ['CY', 'Cl', 'Cn'] as const) {
      expect(Math.abs(a[key])).toBeGreaterThan(1e-4); // really asymmetric
      expect(b[key]).toBeCloseTo(-a[key], 10);
    }
  });

  test('a finer mesh does not change the reference airplane noticeably', () => {
    const usual = createVlm(referenceAirplane, mesh);
    const fine = createVlm(referenceAirplane, { spanwise: 24, chordwise: 6 });
    // Change caused by one motion at a time. Together they can cancel and hide in rounding.
    const change = (model: typeof usual, motion: Partial<FlowState>, key: 'CL' | 'CY' | 'Cl' | 'Cm' | 'Cn') =>
      evaluateVlm(model, { ...level, ...motion }, cg)[key] - evaluateVlm(model, level, cg)[key];

    const cases = [
      { motion: { alpha: 0.05 }, keys: ['CL'], limit: 0.005 },
      { motion: { alpha: 0.05 }, keys: ['Cm'], limit: 0.015 }, // feels the wake at the tail
      { motion: { beta: 0.05 }, keys: ['CY', 'Cl', 'Cn'], limit: 0.005 },
      { motion: { p: 1 }, keys: ['Cl'], limit: 0.005 },
      { motion: { p: 1 }, keys: ['Cn'], limit: 0.06 }, // small number, the least certain of all
      { motion: { q: 1 }, keys: ['CL', 'Cm'], limit: 0.005 },
      { motion: { r: 1 }, keys: ['CY', 'Cl', 'Cn'], limit: 0.005 },
    ] as const;
    for (const { motion, keys, limit } of cases) {
      for (const key of keys) {
        const label = `${key} from ${JSON.stringify(motion)}`;
        expect(relativeError(change(usual, motion, key), change(fine, motion, key)), label).toBeLessThan(limit);
      }
    }
    const drag = [usual, fine].map((model) => evaluateVlm(model, { ...level, alpha: 0.05 }, cg).CDi);
    expect(relativeError(drag[0], drag[1])).toBeLessThan(0.02);
  });

  test('drag does not depend on the mesh when the tail flies in the wake of the wing', () => {
    // Both designs have it there. Without cores in the far wake the aerobat even got negative drag.
    for (const design of [glider, aerobat]) {
      const drag = [8, 12, 14, 20].map((spanwise) => run(toAirplane(design), { alpha: 0.12 }, { spanwise, chordwise: 1 }).CDi);
      expect(Math.max(...drag) / Math.min(...drag), design.name).toBeLessThan(1.02);
    }
  });

  test('a fin on a wing tip continues the wake of the wing, so its drag does not depend on the mesh either', () => {
    const drag = [8, 14, 20].map((spanwise) => run(toAirplane(flyingWing), { alpha: 0.12 }, { spanwise, chordwise: 1 }).CDi);
    expect(Math.max(...drag) / Math.min(...drag)).toBeLessThan(1.005);
  });

  test('moving the tail through the wake of the wing changes the pitching moment smoothly', () => {
    const moment = (tailHeight: number) => {
      const flat = (x: number, z: number, span: number, chord: number): LiftingSurface => ({
        name: 'Surface',
        mirrored: true,
        sections: [0, span / 2].map((y) => ({ leadingEdge: [x, y, z] as Vec3, chord, incidence: 0 })),
      });
      const surfaces = [flat(0, 0, 1.2, 0.2), flat(0.62, tailHeight, 0.44, 0.11)];
      return run({ ...referenceAirplane, surfaces }, { alpha: 0.05 }).Cm;
    };
    const heights = [-10, -5, -2, -1, 0, 1, 2, 5, 10].map((mm) => moment(mm / 1000));
    for (const value of heights) expect(relativeError(value, heights[4])).toBeLessThan(0.01);
  });
});
