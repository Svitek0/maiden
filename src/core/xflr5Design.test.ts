import { describe, expect, test } from 'vitest';
import { meanLineOf } from './airfoils.ts';
import type { Airplane } from './airplane.ts';
import { neutralPoint, stabilityDerivatives } from './derivatives.ts';
import { toAirplane, toComponents } from './designModel.ts';
import { createFlightModel, Flight, handLaunch, STEP } from './flight.ts';
import { massProperties } from './mass.ts';
import { analyze } from './performance.ts';
import { letadlo } from './testdata/letadlo.ts';
import controls from './testdata/xflr5-controls.json';
import withParts from './testdata/xflr5-parts.json';
import { degToRad } from './units.ts';
import { createVlm } from './vlm.ts';
import { parseXflr5, type XflrPlane, type XflrProject } from './xflr5.ts';
import { closestAirfoil, importPlane } from './xflr5Design.ts';

const project = parseXflr5(letadlo);
// JSON does not know tuples and unions of names, but it was written from the same type.
const projects = [project, withParts as unknown as XflrProject, controls as unknown as XflrProject];
const planeOf = (one: XflrProject, name: string) => one.planes.find((plane) => plane.name === name)!;
const airplanes = projects.flatMap((one) => one.planes.map((plane) => ({ name: plane.name, project: one, plane })));

/** The first project with something changed on its airplane. */
const changed = (change: Partial<XflrPlane>) => importPlane(project, { ...project.planes[0], ...change });

test('the real airplane keeps its shape, mass and CG', () => {
  const { design } = importPlane(project, project.planes[0]);
  expect(design.wing).toMatchObject({ span: 0.6, rootChord: 0.13, tipChord: 0.13, sweep: 0, dihedral: 0, twist: 0, airfoil: 'naca4412' });
  expect(design.tail).toMatchObject({ x: 0.3, z: 0, span: 0.2, rootChord: 0.08, tipChord: 0.08, sweep: 0, airfoil: 'naca0012' });
  expect(design.fin).toMatchObject({ x: 0.3, z: 0, height: 0.08, rootChord: 0.1, tipChord: 0.06, place: 'fuselage' });
  expect(design.fin!.height * Math.tan(design.fin!.sweep)).toBeCloseTo(0.04, 7);
  const { mass, centerOfGravity } = massProperties(toComponents(design));
  expect(mass).toBeCloseTo(0.632, 6);
  expect(centerOfGravity[0]).toBeCloseTo(0.041, 6);
  expect(centerOfGravity[2]).toBeCloseTo(0, 6);
});

test('mass in one point is spread, so the airplane does not turn in no time', () => {
  const { design, notes } = importPlane(project, project.planes[0]);
  const { inertia } = massProperties(toComponents(design));
  // The usual radii of gyration of small airplanes are around a quarter of the half span and length.
  const radius = Math.sqrt(inertia.xx / 0.632);
  expect(radius).toBeGreaterThan(0.1 * (0.6 / 2));
  expect(notes.join(' ')).toContain('All the mass was in one point');
  // Never more than half of the airplane, even when it is a very light one.
  const light = changed({ masses: [{ name: 'CG', mass: 0.05, position: [0.041, 0, 0] }] }).design;
  expect(light.parts.map(({ name, mass }) => [name, Number(mass.toFixed(6))])).toEqual([
    ['Motor', 0.005],
    ['Everything else', 0.02],
  ]);
  expect(massProperties(toComponents(light)).centerOfGravity[0]).toBeCloseTo(0.041, 6);
});

test('parts and surfaces together have the mass and the CG that XFLR5 computed', () => {
  for (const { project: { analyses }, project: one, plane } of airplanes) {
    const { mass, centerOfGravity } = massProperties(toComponents(importPlane(one, plane).design));
    const analysis = analyses.find((item) => item.plane === plane.name)!;
    expect(mass, plane.name).toBeCloseTo(analysis.mass, 6);
    // XFLR5 puts the mass of the wing on its camber, here it is flat. That is a part of a millimeter.
    expect(Math.abs(centerOfGravity[0] - analysis.centerOfGravity[0]), plane.name).toBeLessThan(1e-4);
    expect(Math.abs(centerOfGravity[2] - analysis.centerOfGravity[2]), plane.name).toBeLessThan(1e-3);
  }
});

test('an airplane saved as one point gets a motor and stays in the air', () => {
  const { design } = importPlane(project, project.planes[0]);
  // With the elevator neutral it dives, in XFLR5 as well as here. This is about its level flight at 14 m/s.
  const model = createFlightModel({ ...design, elevatorNeutral: -degToRad(6) });
  expect(model.propeller).not.toBeNull();
  const launch = handLaunch(model, analyze(design).stall.speed);
  expect(launch.throttle).toBeGreaterThan(0.4);
  const flight = new Flight(model, launch, null);
  for (let i = 0; i < 10 / STEP && !flight.touching; i++) flight.step({ roll: 0, pitch: 0, yaw: 0, throttle: launch.throttle });
  expect(flight.touching).toBe(false);
});

test('without a motor among the parts it says that there is no propeller', () => {
  const note = 'No part is named motor, so there is no propeller. Set the kind of one part to Motor.';
  const [plane] = projects[1].planes;
  expect(importPlane(projects[1], plane).notes).not.toContain(note);
  const without = { ...plane, masses: plane.masses.filter(({ name }) => name !== 'MOTOR') };
  expect(importPlane(projects[1], without).notes).toContain(note);
});

test('parts are recognized by their name', () => {
  const { design } = importPlane(projects[1], projects[1].planes[0]);
  expect(design.parts.map(({ name, kind }) => [name, kind])).toEqual([
    ['ESP', 'other'],
    ['HC-12 + ant', 'other'],
    ['servo L', 'other'],
    ['servo R', 'other'],
    ['servo El', 'other'],
    ['BAT+ESC', 'battery'],
    ['MOTOR', 'motor'],
  ]);
});

test('flaps become ailerons and an elevator in neutral', () => {
  const down = importPlane(projects[2], planeOf(projects[2], 'zatáčení LEFT'));
  expect(down.design.wing.aileron!.hinge).toBeCloseTo(0.7, 6);
  expect(down.design.wing.aileron!.from).toBeCloseTo(70 / 300, 6);
  expect(down.design.wing.aileron!.to).toBeCloseTo(1, 6);
  expect(down.notes).toContain('Not in the project, so check the size: elevator, rudder.');
  const elevator = importPlane(projects[2], planeOf(projects[2], 'Žádne klapky ELEV DOWN'));
  expect(elevator.design.elevatorNeutral).toBe(0);
  expect(elevator.notes).toContain('Not in the project, so check the size: ailerons, rudder.');
  expect(elevator.notes).toContain('Deflected controls went back to neutral.');
});

test('airfoils are recognized by their shape, not by their name', () => {
  const foil = project.foils.find(({ name }) => name === 'Střednice')!;
  expect(closestAirfoil(foil, '').id).toBe('naca0012');
  const { notes, design } = importPlane(projects[2], planeOf(projects[2], 'Žádne klapky'));
  expect(design.tail!.airfoil).toBe('naca0009');
  expect(notes.filter((note) => note.startsWith('NACA 0010 FIN is not in the list here. NACA 0009 is the closest'))).toHaveLength(1);
  expect(notes.join(' ')).not.toContain('NACA 4412');
  expect(() => closestAirfoil(undefined, 'MH 45')).toThrow('The airfoil MH 45 is missing in the project');
});

describe('a wing with several parts', () => {
  const [root] = project.planes[0].wing.sections;
  const section = (y: number, chord: number, offset: number, dihedral = 0) => ({ ...root, y, chord, offset, dihedral });
  const shape = [section(0, 0.2, 0), section(0.35, 0.18, 0.005), section(0.5, 0.1, 0.05)];
  const { design, notes } = changed({ wing: { ...project.planes[0].wing, sections: shape }, elevator: null, fin: null });

  test('keeps its span and area', () => {
    expect(design.wing.span).toBeCloseTo(1, 7);
    expect(((design.wing.rootChord + design.wing.tipChord) / 2) * design.wing.span).toBeCloseTo(0.35 * 0.38 + 0.15 * 0.28, 7);
    expect(notes[0]).toMatch(/^The wing has several parts in XFLR5\. Here it is one straight part with the same area, up to \d+ mm different\.$/);
  });

  test('keeps its neutral point and loses only the lift that the simpler shape costs', () => {
    const airplane = toAirplane(design);
    const real: Airplane = {
      reference: airplane.reference,
      surfaces: [
        {
          name: 'Wing',
          mirrored: true,
          sections: shape.map(({ y, chord, offset }) => ({ leadingEdge: [offset, y, 0], chord, incidence: 0, meanLine: meanLineOf('naca4412') })),
        },
      ],
    };
    const state = { speed: 12, alpha: 0.05, beta: 0, p: 0, q: 0, r: 0 };
    const [here, there] = [airplane, real].map((one) => {
      const derivatives = stabilityDerivatives(createVlm(one, { spanwise: 24, chordwise: 6 }), state, [0, 0, 0]);
      return { slope: derivatives.alpha.CL, x: neutralPoint(derivatives, [0, 0, 0], one.reference.chord) };
    });
    // The narrow tip of the real wing is closer to an ellipse. Prandtl's lifting line, solved
    // separately with 80 terms of Glauert's series, gives the straight taper 1.34 % less lift.
    expect(here.slope / there.slope - 1).toBeCloseTo(-0.0134, 2);
    expect(Math.abs(here.x - there.x)).toBeLessThan(0.01 * airplane.reference.chord);
  });

  test('dihedral makes the span seen from above shorter', () => {
    const angle = 0.2;
    const sections = [section(0, 0.2, 0, angle), section(0.5, 0.2, 0)];
    const { wing } = changed({ wing: { ...project.planes[0].wing, sections } }).design;
    expect(wing.span).toBeCloseTo(Math.cos(angle), 7);
    expect(wing.dihedral).toBeCloseTo(angle, 7);
  });
});

test('says what had to be left out or moved', () => {
  const [plane] = project.planes;
  const moved = changed({ wing: { ...plane.wing, position: [0.1, 0, 0.02], tilt: 0.03 }, secondWing: plane.wing });
  expect(moved.design.tail!.x).toBeCloseTo(0.2, 7);
  expect(moved.design.tail!.z).toBeCloseTo(-0.02, 7);
  expect(moved.design.wing.incidence).toBeCloseTo(0.03, 7);
  expect(massProperties(toComponents(moved.design)).centerOfGravity[0]).toBeCloseTo(-0.059, 6);
  expect(moved.notes).toContain('Everything is measured from the leading edge of the wing root here, so the numbers moved.');
  expect(moved.notes).toContain('The second wing is left out, Wingmesh knows only one.');
  expect(moved.notes.join(' ')).not.toContain('The analysis used'); // the same airplane, only measured from elsewhere

  const pair = changed({ isFinDouble: true, fin: { ...plane.fin!, position: [0.02, 0.3, 0], mass: 0.01 } });
  expect(pair.design.fin).toMatchObject({ place: 'wingtips', x: 0.02, z: 0 });
  expect(pair.design.fin!.arealDensity).toBeCloseTo(0.01 / (2 * 0.0064), 6);
  expect(pair.notes).toContain('The two fins stand on the wing tips, the only place for a pair here.');

  const heavier = changed({ masses: [{ name: 'CG', mass: 0.7, position: [0.05, 0, 0] }] });
  expect(heavier.notes).toContain('The analysis used 632 g with the CG at 41 mm, the airplane here has 700 g with the CG at 50 mm.');
});

test('sizes outside of the editor are refused', () => {
  const [plane] = project.planes;
  const sections = plane.wing.sections.map((section) => ({ ...section, y: 100 * section.y }));
  expect(() => changed({ wing: { ...plane.wing, sections } })).toThrow('wing.span must be a number from 0.2 to 6');
});

test.each(airplanes)('$name can be analyzed and thrown', ({ project: one, plane }) => {
  const { design } = importPlane(one, plane);
  const { neutralPoint: x, stall } = analyze(design);
  expect(x).toBeGreaterThan(0.04);
  expect(x).toBeLessThan(0.054);
  const model = createFlightModel(design);
  const launch = handLaunch(model, stall.speed);
  const flight = new Flight(model, launch, null);
  for (let i = 0; i < 480; i++) flight.step({ roll: 0, pitch: 0, yaw: 0, throttle: launch.throttle });
  for (const value of [...flight.state.position, ...flight.state.velocity]) expect(Number.isFinite(value)).toBe(true);
});
