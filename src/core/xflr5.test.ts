import { describe, expect, test } from 'vitest';
import { letadlo } from './testdata/letadlo.ts';
import { degToRad } from './units.ts';
import { parseXflr5 } from './xflr5.ts';

describe('project of a real airplane', () => {
  const { planes, analyses, foils } = parseXflr5(letadlo);
  const [plane] = planes;

  test('has the sizes from the technical report', () => {
    expect(planes.map(({ name }) => name)).toEqual(['Letadlo']);
    expect(plane.wing.sections.map(({ y, chord, foil }) => [y, chord, foil])).toEqual([
      [0, 0.13, 'NACA 4412'],
      [0.3, 0.13, 'NACA 4412'],
    ]);
    expect(plane.elevator!.sections.map(({ y, chord, foil }) => [y, chord, foil])).toEqual([
      [0, 0.08, 'NACA 0012'],
      [0.1, 0.08, 'NACA 0012'],
    ]);
    expect(plane.fin!.sections.map(({ y, chord, offset }) => [y, chord, offset])).toEqual([
      [0, 0.1, 0],
      [0.08, 0.06, 0.04],
    ]);
    expect(plane.elevator!.position).toEqual([0.3, 0, 0]);
    expect(plane.secondWing).toBeNull();
    expect(plane.masses).toEqual([{ name: 'CG', mass: 0.632, position: [0.041, 0, 0] }]);
    expect(plane.wing.sections[0].panels).toEqual({
      chordwise: 13,
      spanwise: 19,
      chordSpacing: 'cosine',
      spanSpacing: 'inverse sine',
    });
  });

  test('has the results from the technical report', () => {
    const [analysis] = analyses;
    expect(analysis).toMatchObject({ plane: 'Letadlo', type: 'fixed speed', isVlm1: true, isViscous: false, speed: 12, mass: 0.632 });
    expect(analysis.centerOfGravity).toEqual([0.041, 0, 0]);
    expect(analysis.reference.area).toBeCloseTo(0.078, 9);
    expect(analysis.points).toHaveLength(21);
    const { CL, CDi, CDv } = analysis.points.find(({ alpha }) => Math.abs(alpha - degToRad(2)) < 1e-6)!;
    expect(CL).toBeCloseTo(0.407, 3);
    expect(CDi).toBeCloseTo(0.012, 3);
    expect(CL / CDi).toBeCloseTo(34.78, 2);
    expect(CDv).toBe(0);
  });

  test('has airfoils with their flaps', () => {
    expect(foils).toHaveLength(7);
    const down = foils.find(({ name }) => name === 'NACA 4412___F_DOWN')!;
    expect(down.flap!.hinge).toBeCloseTo(0.7, 9);
    expect(down.flap!.angle).toBeCloseTo(degToRad(20), 9);
    expect(foils.find(({ name }) => name === 'NACA 4412')!.flap).toBeNull();
    for (const { points } of foils) {
      expect(points).toHaveLength(199);
      expect(points[0][0]).toBeCloseTo(1, 9);
      expect(points[198][0]).toBeCloseTo(1, 9);
      expect(Math.min(...points.map(([x]) => x))).toBeCloseTo(0, 9);
    }
  });
});

describe('files that cannot be read', () => {
  test('a file cut anywhere is refused with a sentence, never with a wrong airplane', () => {
    for (let length = 0; length < letadlo.length - 60_000; length += 9973) {
      expect(() => parseXflr5(letadlo.slice(0, length))).toThrow('damaged or saved by another version');
    }
  });

  test('something else than a project', () => {
    expect(() => parseXflr5(Uint8Array.from('{"format":"wingmesh-design"}', (letter) => letter.charCodeAt(0)))).toThrow('a version of XFLR5 that Wingmesh cannot read');
  });

  test('an airplane with a body says so', () => {
    // The flag stands before the position of the body and the list with the only mass, "CG".
    const name = [0, 0, 0, 4, 0, 'C'.charCodeAt(0), 0, 'G'.charCodeAt(0)];
    const at = letadlo.findIndex((_, i) => name.every((byte, k) => letadlo[i + k] === byte));
    const withBody = letadlo.slice();
    withBody[at - 3 * 8 - 8 - 4 - 2 * 8 - 1] = 1;
    expect(() => parseXflr5(withBody)).toThrow('"Letadlo" has a body');
  });

  test('works on a part of a larger buffer', () => {
    const shifted = new Uint8Array(letadlo.length + 5);
    shifted.set(letadlo, 5);
    expect(parseXflr5(shifted.subarray(5)).planes[0].name).toBe('Letadlo');
  });
});
