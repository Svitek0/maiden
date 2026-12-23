import { describe, expect, test } from 'vitest';
import {
  airfoilIds,
  contourOf,
  isAirfoilId,
  meanLineOf,
  negativeStallPoint,
  polarAt,
  REYNOLDS_RANGE,
  stallPoint,
} from './airfoils.ts';
import data from './data/airfoils.json';
import { thinAirfoil } from './meanLine.ts';
import check from './testdata/polar-check.json';
import { degToRad, radToDeg } from './units.ts';

describe('airfoil table', () => {
  test('has 15 airfoils that all lie on their chord', () => {
    expect(airfoilIds).toHaveLength(15);
    for (const id of airfoilIds) {
      const { x, upper, lower } = contourOf(id);
      expect(x[0]).toBe(0);
      expect(x.at(-1)).toBe(1);
      expect(upper).toHaveLength(x.length);
      for (const end of [0, -1]) expect(upper.at(end)! + lower.at(end)!, id).toBeCloseTo(0, 4);
      for (let i = 1; i < x.length - 1; i++) expect(upper[i], id).toBeGreaterThan(lower[i]);
    }
  });

  test('mean lines: symmetric airfoils have none, NACA 2412 has the one it is named after', () => {
    expect(thinAirfoil(meanLineOf('naca0009'))).toEqual({ zeroLiftAngle: 0, moment: 0 });
    const { zeroLiftAngle, moment } = thinAirfoil(meanLineOf('naca2412'));
    expect(radToDeg(zeroLiftAngle)).toBeCloseTo(-2.077, 1);
    expect(moment).toBeCloseTo(-0.0531, 3);
  });

  test('knows its ids', () => {
    expect(isAirfoilId('clarky')).toBe(true);
    for (const id of ['toString', 'CLARKY', '', 3, undefined]) expect(isAirfoilId(id)).toBe(false);
  });
});

describe('polar', () => {
  test('returns the table itself at its grid points', () => {
    const row = data.reynolds.indexOf(100e3);
    const column = data.alphaDeg.indexOf(4);
    const { cl, cd, cm } = polarAt('clarky', degToRad(4), 100e3);
    expect(cl).toBeCloseTo(data.airfoils.clarky.cl[row][column], 12);
    expect(cd).toBeCloseTo(data.airfoils.clarky.cd[row][column], 12);
    expect(cm).toBeCloseTo(data.airfoils.clarky.cm[row][column], 12);
  });

  test('between two Reynolds numbers the middle is their geometric mean', () => {
    const at = (reynolds: number) => polarAt('sd7037', degToRad(3), reynolds).cl;
    expect(at(Math.sqrt(300e3 * 500e3))).toBeCloseTo((at(300e3) + at(500e3)) / 2, 12);
    expect(at(Math.sqrt(30e3 * 40e3))).toBeCloseTo((at(30e3) + at(40e3)) / 2, 12);
  });

  test('outside the table it stays at the nearest edge', () => {
    expect(polarAt('e387', 0.05, 1e3)).toEqual(polarAt('e387', 0.05, REYNOLDS_RANGE.min));
    expect(polarAt('e387', 0.05, 5e6)).toEqual(polarAt('e387', 0.05, REYNOLDS_RANGE.max));
    expect(polarAt('e387', 1, 1e5)).toEqual(polarAt('e387', degToRad(20), 1e5));
  });

  test('halfway between the grid points it stays close to NeuralFoil', () => {
    // An error of 0.05 in cl is half a degree of incidence, less than a built wing is off.
    const errors = check.points.map(({ airfoil, alphaDeg, reynolds, cl }) => {
      if (!isAirfoilId(airfoil)) throw new Error(airfoil);
      return Math.abs(polarAt(airfoil, degToRad(alphaDeg), reynolds).cl - cl);
    });
    expect(errors).toHaveLength(300);
    expect(Math.max(...errors)).toBeLessThan(0.05);
    expect(errors.sort((a, b) => a - b)[150]).toBeLessThan(0.005);
  });
});

test('a symmetric airfoil stalls the same way upside down', () => {
  for (const id of ['naca0009', 'naca0012'] as const) {
    const [up, down] = [stallPoint(id, 90e3), negativeStallPoint(id, 90e3)];
    expect(down.cl).toBeCloseTo(-up.cl, 1);
    expect(down.alpha).toBeCloseTo(-up.alpha, 9);
  }
});

test('a cambered airfoil holds less upside down', () => {
  expect(-negativeStallPoint('naca4412', 100e3).cl).toBeLessThan(0.7 * stallPoint('naca4412', 100e3).cl);
});
