import { describe, expect, test } from 'vitest';
import { layerAt, waveGrowth } from './closures.ts';
import { marchSide } from './march.ts';

const plate = (reynolds: number, critical: number, count = 200) => {
  const at = Array.from({ length: count }, (_, i) => 0.002 * 500 ** (i / (count - 1)));
  // From rest to the full speed within the first millimeters, then constant.
  return marchSide(at.map(() => 1), at, { reynolds, critical });
};

describe('layer on a flat plate', () => {
  test('laminar one is the exact solution of Blasius', () => {
    const reynolds = 100_000;
    const { stations } = plate(reynolds, 1000);
    const end = stations.at(-1)!;
    const root = Math.sqrt(reynolds * end.at);
    const h = end.delta / end.theta;
    const { friction } = layerAt('laminar', end.theta, end.delta, 0, 1, reynolds);
    expect(Math.abs(((end.theta / end.at) * root) / 0.664 - 1)).toBeLessThan(0.01);
    expect(Math.abs(h / 2.591 - 1)).toBeLessThan(0.01);
    expect(Math.abs((friction * root) / 0.664 - 1)).toBeLessThan(0.01);
  });

  // Schubauer and Skramstad measured the transition from Re 2.8 to 3.9 million in calm air.
  test('waves in the exact layer reach the size of 9 where the transition was measured', () => {
    let [n, x] = [0, 1e4];
    for (; n < 9; x *= 1.001) {
      const theta = 0.664 / Math.sqrt(x); // over x
      n += (waveGrowth(2.591, 0.664 * Math.sqrt(x), n, 9) / theta) * 0.001;
    }
    expect(x).toBeGreaterThan(2.8e6);
    expect(x).toBeLessThan(3.9e6);
  });

  test('the layer of the solver is a bit fuller, so its transition comes later', () => {
    // The friction formula of XFOIL is 3 % low here. It makes H 2.568 instead of 2.591, and the
    // growth of the waves is very sensitive to it. A known weak spot of the model, not a target.
    const { stations, turbulentFrom } = plate(10e6, 9, 800);
    expect(stations[100].delta / stations[100].theta).toBeCloseTo(2.568, 2);
    expect(stations[turbulentFrom].at * 10).toBeCloseTo(4.0, 1);
  });

  test('turbulent one has the friction of the 1/7 power law', () => {
    const reynolds = 5e6;
    const { stations } = plate(reynolds, 0.5);
    const end = stations.at(-1)!;
    const { friction, h } = layerAt('turbulent', end.theta, end.delta, end.third, 1, reynolds);
    expect(friction / (0.0592 * reynolds ** -0.2)).toBeGreaterThan(0.9);
    expect(friction / (0.0592 * reynolds ** -0.2)).toBeLessThan(1.1);
    expect(h).toBeGreaterThan(1.3);
    expect(h).toBeLessThan(1.45);
  });
});
