import { describe, expect, test } from 'vitest';
import type { Airplane } from './airplane.ts';
import type { FlowState } from './axes.ts';
import { type Derivatives, neutralPoint, stabilityDerivatives, staticMargin } from './derivatives.ts';
import type { MeshOptions } from './mesh.ts';
import { referenceAirplane } from './testdata/referenceAirplane.ts';
import reference from './testdata/vlm-reference.json';
import type { Vec3 } from './vec3.ts';
import { createVlm, evaluateVlm } from './vlm.ts';

const level: FlowState = { speed: 13, alpha: 0, beta: 0, p: 0, q: 0, r: 0 };
const cg: Vec3 = [0.06, 0, 0];
const usualMesh: MeshOptions = { spanwise: 12, chordwise: 4 };
const chord = referenceAirplane.reference.chord;

/** The converged reference has zero incidence, see scripts/build-vlm-reference.py. */
const withoutIncidence: Airplane = {
  ...referenceAirplane,
  surfaces: referenceAirplane.surfaces.map((surface) => ({
    ...surface,
    sections: surface.sections.map((section) => ({ ...section, incidence: 0 })),
  })),
};
const derive = (airplane: Airplane, state = level, center = cg, mesh = usualMesh) =>
  stabilityDerivatives(createVlm(airplane, mesh), state, center);

/** Names used by AeroSandbox. */
const named = ({ alpha, beta, p, q, r }: Derivatives) => ({
  CLa: alpha.CL,
  Cma: alpha.Cm,
  CYb: beta.CY,
  Clb: beta.Cl,
  Cnb: beta.Cn,
  Clp: p.Cl,
  Cnp: p.Cn,
  CLq: q.CL,
  Cmq: q.Cm,
  Clr: r.Cl,
  Cnr: r.Cn,
});
type Name = keyof ReturnType<typeof named>;
const names = Object.keys(reference.convergedAirplane) as Name[];
const tolerance = (name: Name) => (name === 'Cnp' ? 0.15 : 0.01);

describe('derivatives', () => {
  test.each(names)('%s matches AeroSandbox extrapolated to an infinitely fine mesh', (name) => {
    const expected = reference.convergedAirplane[name];
    expect(Math.abs(named(derive(withoutIncidence))[name] / expected - 1)).toBeLessThan(tolerance(name));
  });

  test('the neutral point does not depend on where the CG is', () => {
    const ahead = neutralPoint(derive(referenceAirplane, level, [0.02, 0, 0]), [0.02, 0, 0], chord);
    const behind = neutralPoint(derive(referenceAirplane, level, [0.15, 0, 0]), [0.15, 0, 0], chord);
    // Not exactly equal: the formula leaves out drag, which is worth 0.13 m * CD / CLα.
    const { alpha } = derive(referenceAirplane);
    const drag = evaluateVlm(createVlm(referenceAirplane, usualMesh), level, cg).CDi;
    const neglected = (0.13 * drag) / alpha.CL;
    expect(neglected).toBeLessThan(5e-5);
    expect(Math.abs(ahead - behind)).toBeLessThan(1.1 * neglected);
  });

  test('with the CG at the neutral point the moment does not change with angle of attack', () => {
    const point: Vec3 = [neutralPoint(derive(referenceAirplane), cg, chord), 0, 0];
    const derivatives = derive(referenceAirplane, level, point);
    expect(Math.abs(derivatives.alpha.Cm)).toBeLessThan(1e-3); // it is -1.0 with the CG at 60 mm
    expect(Math.abs(staticMargin(derivatives, point, chord))).toBeLessThan(1e-3);
  });

  test('static margin is positive with the CG ahead of the neutral point and negative behind it', () => {
    const margin = (x: number) => staticMargin(derive(referenceAirplane, level, [x, 0, 0]), [x, 0, 0], chord);
    expect(margin(0.06)).toBeGreaterThan(0.15);
    expect(margin(0.14)).toBeLessThan(-0.15);
  });

  test('turning about the origin instead of the CG explains the CLq dispute', () => {
    // Moving the center of rotation ahead by x adds an angle of attack q*x/V.
    const { alpha, q } = derive(referenceAirplane);
    const shift = (2 * cg[0]) / chord;
    const ratio = reference.rotationAboutOrigin.CLq / reference.rotationAboutCg.CLq;
    expect((q.CL + alpha.CL * shift) / q.CL).toBeCloseTo(ratio, 2);
  });

  test('derivatives do not depend on speed', () => {
    const slow = named(derive(referenceAirplane, { ...level, speed: 5 }));
    const fast = named(derive(referenceAirplane, { ...level, speed: 40 }));
    for (const name of names) expect(slow[name]).toBeCloseTo(fast[name], 9);
  });

  test('controls push the airplane the way the pilot expects', () => {
    const { elevator, aileron, rudder } = derive(referenceAirplane).controls;
    expect(elevator.CL).toBeGreaterThan(0); // trailing edge down lifts the tail
    expect(elevator.Cm).toBeLessThan(0); // and lowers the nose
    expect(aileron.Cl).toBeGreaterThan(0); // rolls right
    expect(aileron.CL).toBeCloseTo(0, 9);
    expect(rudder.Cn).toBeGreaterThan(0); // turns the nose right
    expect(rudder.CY).toBeLessThan(0); // by pushing the tail left
  });

  test('a finer mesh does not change the control effects noticeably', () => {
    const usual = derive(referenceAirplane).controls;
    const fine = derive(referenceAirplane, level, cg, { spanwise: 24, chordwise: 8 }).controls;
    expect(Math.abs(usual.elevator.Cm / fine.elevator.Cm - 1)).toBeLessThan(0.02);
    expect(Math.abs(usual.aileron.Cl / fine.aileron.Cl - 1)).toBeLessThan(0.02);
    expect(Math.abs(usual.rudder.Cn / fine.rudder.Cn - 1)).toBeLessThan(0.02);
  });
});
