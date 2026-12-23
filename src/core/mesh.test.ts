import { describe, expect, test } from 'vitest';
import type { Airplane, Section } from './airplane.ts';
import { buildMesh, type Mesh } from './mesh.ts';
import { nacaMeanLine } from './testdata/nacaMeanLine.ts';
import { referenceAirplane } from './testdata/referenceAirplane.ts';
import { degToRad } from './units.ts';

const section = (y: number, z = 0, chord = 0.2, incidence = 0): Section => ({
  leadingEdge: [0, y, z],
  chord,
  incidence,
});
const airplane = (sections: Section[], mirrored = true): Airplane => ({
  surfaces: [{ name: 'Test', mirrored, sections }],
  reference: { area: 1, chord: 1, span: 1 },
});
const point = (points: Float64Array, panel: number) => [...points.subarray(3 * panel, 3 * panel + 3)];
const expectPoint = (actual: number[], expected: number[]) =>
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 12));

/** Panel area of one surface. */
function surfaceArea(mesh: Mesh, surface: number): number {
  return mesh.area.reduce(
    (sum, area, panel) =>
      mesh.surfaceOfStrip[Math.floor(panel / mesh.chordwise)] === surface ? sum + area : sum,
    0,
  );
}

describe('mesh', () => {
  test('puts the vortex at 1/4 and the control point at 3/4 of the panel', () => {
    const mesh = buildMesh(airplane([section(0), section(1)], false), { spanwise: 1, chordwise: 1 });
    expect(mesh.count).toBe(1);
    expectPoint(point(mesh.vortexStart, 0), [0.05, 0, 0]);
    expectPoint(point(mesh.vortexEnd, 0), [0.05, 1, 0]);
    expectPoint(point(mesh.controlPoint, 0), [0.15, 0.5, 0]);
    expectPoint(point(mesh.normal, 0), [0, 0, 1]);
    expect(mesh.area[0]).toBeCloseTo(0.2, 12);
  });

  test('positive incidence turns the normal aft', () => {
    const incidence = degToRad(2);
    const wing = airplane([section(0, 0, 0.2, incidence), section(1, 0, 0.2, incidence)]);
    const mesh = buildMesh(wing, { spanwise: 3, chordwise: 2 });
    for (let panel = 0; panel < mesh.count; panel++) {
      const [x, y, z] = point(mesh.normal, panel);
      // Its ratio is the sine, not the tangent: the vortices stay flat, see spanStrips.
      expect(x / z).toBeCloseTo(Math.sin(incidence), 12);
      expect(y).toBeCloseTo(0, 12);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
    }
  });

  test('the halves of a wing meet without a gap', () => {
    const mesh = buildMesh(referenceAirplane, { spanwise: 6, chordwise: 2 });
    const lastLeft = 5 * mesh.chordwise;
    const firstRight = 6 * mesh.chordwise;
    expectPoint(point(mesh.vortexEnd, lastLeft), point(mesh.vortexStart, firstRight));
    expect(mesh.vortexEnd[3 * lastLeft + 1]).toBeCloseTo(0, 12);
  });

  test('every section lies on a panel edge and panels get narrow at the tip', () => {
    const mesh = buildMesh(airplane([section(0), section(0.37), section(1)]), { spanwise: 10, chordwise: 1 });
    const right = [...Array(mesh.count).keys()].filter((i) => mesh.controlPoint[3 * i + 1] > 0);
    const ends = right.map((i) => mesh.vortexEnd[3 * i + 1]);
    const widths = right.map((i) => mesh.vortexEnd[3 * i + 1] - mesh.vortexStart[3 * i + 1]);
    expect(right).toHaveLength(10);
    expect(Math.min(...ends.map((y) => Math.abs(y - 0.37)))).toBeLessThan(1e-12);
    expect(widths.at(-1)!).toBeLessThan(0.2 * Math.max(...widths));
  });

  test('control points sit in the middle of the angle, not of the width', () => {
    const mesh = buildMesh(airplane([section(0), section(1)]), { spanwise: 2, chordwise: 1 });
    // Two strips on the right half: edges at 0, 90 and 180 degrees, control points at 45 and 135.
    const y = (degrees: number) => (1 - Math.cos(degToRad(degrees))) / 2;
    expectPoint(point(mesh.vortexEnd, 2), [0.05, y(90), 0]);
    expectPoint(point(mesh.controlPoint, 2), [0.15, y(45), 0]);
    expectPoint(point(mesh.controlPoint, 3), [0.15, y(135), 0]);
    expectPoint(point(mesh.forcePoint, 3), [0.05, y(135), 0]);
  });

  test('camber tilts the normals forward in front of the highest point and aft behind it', () => {
    const cambered: Section = { ...section(0), meanLine: nacaMeanLine(0.04, 0.4) };
    const wing = airplane([cambered, { ...cambered, leadingEdge: [0, 1, 0] }]);
    const mesh = buildMesh(wing, { spanwise: 1, chordwise: 10 });
    expect(mesh.normal[0]).toBeLessThan(0);
    expect(mesh.normal[3 * 9]).toBeGreaterThan(0);
  });

  test('reference airplane has the areas from SPEC.md', () => {
    const mesh = buildMesh(referenceAirplane, { spanwise: 12, chordwise: 6 });
    expect(mesh.count).toBe((24 + 24 + 12) * 6);
    // The spec gives the projected area, the real one is larger by the dihedral.
    expect(surfaceArea(mesh, 0) * Math.cos(degToRad(4))).toBeCloseTo(0.24, 12);
    expect(surfaceArea(mesh, 1)).toBeCloseTo(0.44 * 0.11, 12);
    expect(surfaceArea(mesh, 2)).toBeCloseTo((0.15 * (0.13 + 0.09)) / 2, 12);
  });

  test('a control moves only its part of the span, however the strips fall', () => {
    const wing: Airplane = {
      ...airplane([section(0), section(1)]),
      surfaces: [
        {
          name: 'Test',
          mirrored: true,
          sections: [section(0), section(1)],
          controls: [{ name: 'aileron', hinge: 0, from: 0.6, to: 0.95, opposite: true }],
        },
      ],
    };
    for (const spanwise of [3, 7, 12]) {
      const mesh = buildMesh(wing, { spanwise, chordwise: 1 });
      const moving = mesh.controls.get('aileron')!;
      const covered = { left: 0, right: 0 };
      moving.forEach((share, strip) => {
        const width = mesh.wakeEnd[3 * strip + 1] - mesh.wakeStart[3 * strip + 1];
        covered[mesh.controlPoint[3 * strip + 1] < 0 ? 'left' : 'right'] += share * width;
        if (Math.abs(mesh.wakeEnd[3 * strip + 1]) <= 0.6 && Math.abs(mesh.wakeStart[3 * strip + 1]) <= 0.6) {
          expect(Math.abs(share)).toBe(0);
        }
      });
      expect(covered.left).toBeCloseTo(0.35, 12);
      expect(covered.right).toBeCloseTo(-0.35, 12);
    }
  });

  test('the left half is an exact mirror image of the right half', () => {
    const mesh = buildMesh(referenceAirplane, { spanwise: 5, chordwise: 3 });
    const wingStrips = 10;
    for (let strip = 0; strip < wingStrips; strip++) {
      for (let row = 0; row < mesh.chordwise; row++) {
        const panel = strip * mesh.chordwise + row;
        const twin = (wingStrips - 1 - strip) * mesh.chordwise + row;
        const [x, y, z] = point(mesh.controlPoint, twin);
        const [nx, ny, nz] = point(mesh.normal, twin);
        expectPoint(point(mesh.controlPoint, panel), [x, -y, z]);
        expectPoint(point(mesh.normal, panel), [nx, -ny, nz]);
      }
    }
  });

  test('rejects surfaces that cannot be meshed', () => {
    const options = { spanwise: 2, chordwise: 1 };
    expect(() => buildMesh(airplane([section(0)]), options)).toThrow('at least two sections');
    expect(() => buildMesh(airplane([section(0), section(0)]), options)).toThrow('same span position');
  });
});
