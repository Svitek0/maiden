import { describe, expect, test } from 'vitest';
import { type MeanLine, panelSlopes, solveSection, thinAirfoil } from './meanLine.ts';
import { nacaMeanLine } from './testdata/nacaMeanLine.ts';
import { radToDeg } from './units.ts';

const flap = (hinge: number): MeanLine => ({ x: [0, hinge, 1], z: [0, 0, hinge - 1] });
// Different kinds of bending: an arch, a tail bent back up, a small flap.
const reflexed: MeanLine = { x: [0, 0.3, 0.8, 1], z: [0, 0.02, 0.004, 0] };
const shapes = [nacaMeanLine(0.02, 0.4), reflexed, flap(0.7), flap(0.8)];

describe('thin airfoil theory', () => {
  test('NACA 2412: no lift at -2.077 degrees, moment -0.0531', () => {
    const { zeroLiftAngle, moment } = thinAirfoil(nacaMeanLine(0.02, 0.4));
    expect(radToDeg(zeroLiftAngle)).toBeCloseTo(-2.077, 3);
    expect(moment).toBeCloseTo(-0.0531, 4);
  });

  test('a parabolic arch of height h: no lift at -2h, moment -pi h', () => {
    const { zeroLiftAngle, moment } = thinAirfoil(nacaMeanLine(0.03, 0.5, 2001));
    expect(zeroLiftAngle).toBeCloseTo(-0.06, 6);
    expect(moment).toBeCloseTo(-0.03 * Math.PI, 6);
  });

  test('a flap that is the whole airfoil only turns it, a flap of zero length does nothing', () => {
    expect(thinAirfoil(flap(0)).zeroLiftAngle).toBeCloseTo(-1, 12);
    expect(thinAirfoil(flap(0)).moment).toBeCloseTo(0, 12);
    expect(thinAirfoil(flap(1))).toEqual({ zeroLiftAngle: 0, moment: 0 });
  });

  test('a flap follows the formulas of Glauert', () => {
    for (const hinge of [0.6, 0.7, 0.8]) {
      const angle = Math.acos(1 - 2 * hinge);
      const { zeroLiftAngle, moment } = thinAirfoil(flap(hinge));
      expect(zeroLiftAngle).toBeCloseTo((angle - Math.sin(angle)) / Math.PI - 1, 12);
      expect(moment).toBeCloseTo((-Math.sin(angle) * (1 - Math.cos(angle))) / 2, 12);
    }
  });
});

describe('panels of one section', () => {
  test('turning flat panels shifts the zero lift angle and adds no moment', () => {
    for (const count of [1, 2, 4, 7]) {
      const { zeroLiftAngle, moment } = solveSection(new Array(count).fill(0.1));
      expect(zeroLiftAngle).toBeCloseTo(0.1, 12);
      expect(moment).toBeCloseTo(0, 12);
    }
  });

  test('corrected slopes give the lift and moment of the whole mean line on any mesh', () => {
    for (const shape of shapes) {
      const wanted = thinAirfoil(shape);
      for (const count of [2, 3, 4, 8]) {
        const { zeroLiftAngle, moment } = solveSection(panelSlopes(shape, count));
        expect(zeroLiftAngle).toBeCloseTo(wanted.zeroLiftAngle, 12);
        expect(moment).toBeCloseTo(wanted.moment, 12);
      }
      expect(solveSection(panelSlopes(shape, 1)).zeroLiftAngle).toBeCloseTo(wanted.zeroLiftAngle, 12);
    }
  });

  test('many panels need almost no correction', () => {
    const arch = nacaMeanLine(0.02, 0.4, 2001);
    const at = (x: number) => (2 * 0.02 * (0.4 - x)) / (x < 0.4 ? 0.4 : 0.6) ** 2;
    panelSlopes(arch, 50).forEach((slope, row) => expect(slope).toBeCloseTo(at((row + 0.5) / 50), 2));
  });

  test('a straight mean line has no slope', () => {
    expect(panelSlopes({ x: [0, 1], z: [0, 0] }, 4).every((slope) => Math.abs(slope) === 0)).toBe(true);
  });
});
