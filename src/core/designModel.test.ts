import { describe, expect, test } from 'vitest';
import type { FlowState } from './axes.ts';
import { stabilityDerivatives } from './derivatives.ts';
import type { Design, FinDesign, WingDesign } from './design.ts';
import {
  isTailInWing,
  meanChord,
  surfaceMasses,
  thicknessOf,
  toAirplane,
  toComponents,
  wingTip,
} from './designModel.ts';
import { massProperties } from './mass.ts';
import { flyingWing, templates, trainer } from './templates.ts';
import { referenceAirplane } from './testdata/referenceAirplane.ts';
import { degToRad } from './units.ts';
import { createVlm, evaluateVlm } from './vlm.ts';

const level: FlowState = { speed: 13, alpha: 0, beta: 0, p: 0, q: 0, r: 0 };
const mesh = { spanwise: 12, chordwise: 4 };

const plainWing: WingDesign = {
  span: 1.2,
  rootChord: 0.2,
  tipChord: 0.2,
  sweep: 0,
  dihedral: 0,
  incidence: 0,
  twist: 0,
  airfoil: 'naca0009',
  arealDensity: 0.5,
  aileron: { hinge: 0.75, from: 0.6, to: 1 },
};
const wingOnly = (wing: Partial<WingDesign>, fin: FinDesign | null = null): Design => ({
  name: 'Test',
  elevatorNeutral: 0,
  wing: { ...plainWing, ...wing },
  tail: null,
  fin,
  fuselage: { x: 0, z: 0, length: 1, width: 0.1, height: 0.1, mass: 0 },
  motor: { thrust: 6, topSpeed: 20 },
  parts: [],
});
const fin: FinDesign = {
  place: 'fuselage',
  x: 0.6,
  z: 0.03,
  height: 0.15,
  rootChord: 0.13,
  tipChord: 0.09,
  sweep: degToRad(15),
  airfoil: 'naca0009',
  arealDensity: 0.4,
  hinge: 0.7,
};

describe('design to airplane', () => {
  test('the airplane from SPEC.md entered as a design flies the same', () => {
    const design: Design = {
      ...wingOnly({ dihedral: degToRad(4), incidence: degToRad(2) }, fin),
      tail: {
        x: 0.62,
        z: 0.03,
        span: 0.44,
        rootChord: 0.11,
        tipChord: 0.11,
        sweep: 0,
        incidence: 0,
        airfoil: 'naca0009',
        arealDensity: 0.4,
        hinge: 0.7,
      },
    };
    const airplane = toAirplane(design);
    expect(airplane.reference.area).toBeCloseTo(0.24, 12);
    expect(airplane.reference.chord).toBeCloseTo(0.2, 12);
    const [ours, expected] = [airplane, referenceAirplane].map((plane) =>
      stabilityDerivatives(createVlm(plane, mesh), level, [0.06, 0, 0]),
    );
    const flat = ({ controls, ...rest }: typeof ours) => Object.values({ ...rest, ...controls }).flatMap(Object.values);
    const values: number[] = flat(ours);
    expect(Object.keys(ours.controls).sort()).toEqual(['aileron', 'elevator', 'rudder']);
    flat(expected).forEach((value, i) => expect(values[i]).toBeCloseTo(value, 8));
  });

  test('mean chord is the integral of the chord squared', () => {
    const [root, tip] = [0.28, 0.17];
    const steps = 10_000;
    let sum = 0;
    for (let i = 0; i < steps; i++) sum += (root + ((tip - root) * (i + 0.5)) / steps) ** 2 / steps;
    expect(meanChord(root, tip)).toBeCloseTo(sum / ((root + tip) / 2), 8);
    expect(meanChord(0.2, 0.2)).toBeCloseTo(0.2, 12);
  });

  test('the tail is set at its own angle', () => {
    const tail = { ...trainer.tail!, incidence: 0.04 };
    const { sections } = toAirplane({ ...trainer, tail }).surfaces[1];
    expect(sections.map(({ incidence }) => incidence)).toEqual([0.04, 0.04]);
  });

  test('washout unloads the tips', () => {
    const { sections } = toAirplane(wingOnly({ incidence: 0.03, twist: -0.05 })).surfaces[0];
    expect(sections[0].incidence).toBeCloseTo(0.03, 12);
    expect(sections[1].incidence).toBeCloseTo(-0.02, 12);
  });

  test('without a tail the ailerons also pitch, with a tail they do not', () => {
    const run = (design: Design, control: string) =>
      evaluateVlm(createVlm(toAirplane(design), mesh), level, [0.05, 0, 0], { [control]: 0.1 });
    const flyingWing = wingOnly({ sweep: degToRad(25) });
    expect(run(flyingWing, 'elevator').CL).toBeGreaterThan(0.05);
    expect(run(flyingWing, 'elevator').Cm).toBeLessThan(-0.02);
    expect(Math.abs(run(flyingWing, 'elevator').Cl)).toBeLessThan(1e-12);
    expect(run(flyingWing, 'aileron').Cl).toBeGreaterThan(0.02);
    expect(Math.abs(run(flyingWing, 'aileron').CL)).toBeLessThan(1e-12);

    const wing = toAirplane(trainer).surfaces.find(({ name }) => name === 'Wing')!;
    expect(wing.controls!.map(({ name }) => name)).toEqual(['aileron']);
  });

  test('wing tip fins follow the tips and have no rudder', () => {
    const design = wingOnly({ sweep: degToRad(45), dihedral: degToRad(10) }, { ...fin, place: 'wingtips', x: 0.01, z: 0.02 });
    const [, tipFin] = toAirplane(design).surfaces;
    const [x, y, z] = tipFin.sections[0].leadingEdge;
    expect(x).toBeCloseTo(0.6 + 0.01, 12);
    expect(y).toBeCloseTo(0.6, 12);
    expect(z).toBeCloseTo(0.6 * Math.tan(degToRad(10)) + 0.02, 12);
    expect(tipFin.mirrored).toBe(true);
    expect(tipFin.controls).toEqual([]);
    // Both fins push the same way in a sideslip and turn the nose into the wind.
    const { beta } = stabilityDerivatives(createVlm(toAirplane(design), mesh), level, [0.3, 0, 0]);
    expect(beta.CY).toBeLessThan(-0.1);
    expect(beta.Cn).toBeGreaterThan(0);
  });
});

describe('design to masses', () => {
  const massOf = (design: Design) => massProperties(toComponents(design));

  test('the material of an airfoil sits where the integral of its thickness says', () => {
    // Integrated by hand from the NACA 4-digit thickness formula.
    const { center, thickness } = thicknessOf('naca0012');
    expect(center).toBeCloseTo(0.4204, 3);
    expect(thickness).toBeCloseTo(0.0822, 3);
  });

  test('a rectangular wing: mass, center and roll inertia of a flat plate', () => {
    const { mass, centerOfGravity, inertia } = massOf(wingOnly({}));
    expect(mass).toBeCloseTo(1.2 * 0.2 * 0.5, 12);
    expect(centerOfGravity[0]).toBeCloseTo(0.2 * thicknessOf('naca0009').center, 12);
    expect(centerOfGravity[1]).toBeCloseTo(0, 12);
    expect(inertia.xx / ((mass * 1.2 ** 2) / 12)).toBeCloseTo(1, 3);
  });

  test('a strip is thin across the surface, whether it lies flat or stands', () => {
    const { thickness } = thicknessOf('naca0009');
    const upright = { ...fin, rootChord: 0.1, tipChord: 0.1 };
    const parts = toComponents(wingOnly({}, upright));
    const expectSize = (name: string, expected: number[]) =>
      parts.find((part) => part.name === name)!.size.forEach((side, i) => expect(side).toBeCloseTo(expected[i], 12));
    expectSize('Wing', [0.2, 0.06, 0.2 * thickness]);
    expectSize('Vertical tail', [0.1, 0.1 * thickness, 0.015]);
  });

  test('sweep moves the mass aft, dihedral adds surface and lifts the mass', () => {
    const [sweep, dihedral] = [degToRad(25), degToRad(10)];
    const plain = massOf(wingOnly({}));
    const { mass, centerOfGravity } = massOf(wingOnly({ sweep, dihedral }));
    expect(mass).toBeCloseTo(plain.mass / Math.cos(dihedral), 12);
    // The middle of each half is a quarter of the span from the center.
    expect(centerOfGravity[0] - plain.centerOfGravity[0]).toBeCloseTo(0.3 * Math.tan(sweep), 12);
    expect(centerOfGravity[2]).toBeCloseTo(0.3 * Math.tan(dihedral), 12);
  });

  test('a fin weighs its area once on the fuselage and twice on the wing tips', () => {
    const wing = massOf(wingOnly({})).mass;
    const area = (0.15 * (0.13 + 0.09)) / 2;
    expect(massOf(wingOnly({}, fin)).mass - wing).toBeCloseTo(area * 0.4, 12);
    expect(massOf(wingOnly({}, { ...fin, place: 'wingtips' })).mass - wing).toBeCloseTo(2 * area * 0.4, 12);
  });

  test('masses of the surfaces, zero for a missing one', () => {
    const { wing, tail, fin: finMass } = surfaceMasses(wingOnly({}, fin));
    expect(wing).toBeCloseTo(0.12, 12);
    expect(tail).toBe(0);
    expect(finMass).toBeCloseTo(((0.15 * (0.13 + 0.09)) / 2) * 0.4, 12);
  });

  test('moving the battery moves the center of gravity by its share of the mass', () => {
    const before = massOf(trainer);
    const parts = trainer.parts.map((part) => {
      const [x, y, z] = part.position;
      return part.kind === 'battery' ? { ...part, position: [x + 0.01, y, z] as const } : part;
    });
    const after = massOf({ ...trainer, parts } as Design);
    const shift = after.centerOfGravity[0] - before.centerOfGravity[0];
    expect(shift).toBeCloseTo((0.01 * 0.185) / before.mass, 12);
  });
});

describe('fin sections', () => {
  const heights = (design: Design) =>
    toAirplane(design)
      .surfaces.at(-1)!
      .sections.map(({ leadingEdge }) => leadingEdge[2]);

  test('one more lies where the wing tip meets the fin', () => {
    const tip = wingTip(flyingWing.wing)[2];
    const below = { ...flyingWing, fin: { ...flyingWing.fin!, z: -0.05 } };
    expect(heights(below)).toHaveLength(3);
    expect(heights(below)[1]).toBeCloseTo(tip, 12);
    expect(heights({ ...flyingWing, fin: { ...flyingWing.fin!, z: 0.01 } })).toHaveLength(2);
  });

  test('the added section keeps the shape', () => {
    const fin = { ...flyingWing.fin!, z: -0.05 };
    const [bottom, middle, top] = toAirplane({ ...flyingWing, fin }).surfaces.at(-1)!.sections;
    const t = 0.05 / fin.height;
    expect(middle.chord).toBeCloseTo(bottom.chord + t * (top.chord - bottom.chord), 12);
    expect(middle.leadingEdge[0]).toBeCloseTo(bottom.leadingEdge[0] + 0.05 * Math.tan(fin.sweep), 12);
  });
});

describe('tail inside the wing', () => {
  const withTail = (x: number, z: number) => ({ ...trainer, tail: { ...trainer.tail!, x, z } });

  test.each([
    ['in the middle of the chord', 0.05, 0, true],
    ['only the tips touch, because of the dihedral', 0.05, 0.017, true],
    ['right behind the wing', 0.23, 0, false],
    ['ahead of the wing', -0.3, 0, false],
    ['well above the wing', 0.05, 0.1, false],
  ])('%s', (_, x, z, expected) => {
    expect(isTailInWing(withTail(x, z))).toBe(expected);
  });

  test('no template has it', () => {
    for (const design of templates) expect(isTailInWing(design)).toBe(false);
  });
});
