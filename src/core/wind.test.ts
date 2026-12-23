import { describe, expect, test } from 'vitest';
import { add, type Vec3 } from './vec3.ts';
import { changeWind, createWind, type Weather } from './wind.ts';

const weather: Weather = { speed: 10, from: 0.4, gusts: 1, seed: 1 };
const calm = createWind({ ...weather, gusts: 0 })!;

/** Only the gusts, without the mean wind. */
function gusts(seed: number) {
  const wind = createWind({ ...weather, seed })!;
  return (position: Vec3, time = 0): Vec3 => {
    const [u, v, w] = wind.at(position, time);
    const mean = calm.at(position, time);
    return [u - mean[0], v - mean[1], w - mean[2]];
  };
}

// MIL-F-8785C by hand for 10 m/s at the mast and gusts of 15 m = 49.21 ft:
// 0.177 + 0.000823 * 49.21 = 0.2175, sigma_u = 1 / 0.2175^0.4, L_u = 15 m / 0.2175^1.2.
const SIGMA = { horizontal: 1.841, vertical: 1 };
const LENGTH = { horizontal: 93.6, vertical: 15 };
/** So high the ground does not matter. */
const HIGH = 100;

describe('mean wind', () => {
  test('blows from where it should', () => {
    const mast = 6.096;
    const [x, y] = createWind({ ...weather, from: 0, gusts: 0 })!.at([0, 0, -mast], 0);
    expect(x).toBeCloseTo(-10, 12); // from the north, so to the south
    expect(y).toBeCloseTo(0, 12);
    const east = createWind({ ...weather, from: Math.PI / 2, gusts: 0 })!.at([0, 0, -mast], 0);
    expect(east[0]).toBeCloseTo(0, 12);
    expect(east[1]).toBeCloseTo(-10, 12);
  });

  test('grows with height like the standard says', () => {
    const at = (height: number) => Math.hypot(...calm.at([30, -20, -height], 7));
    // ln(h / 0.15 ft) / ln(20 / 0.15), for example ln(20) / ln(133.3) = 2.996 / 4.893 at 3 ft.
    expect(at(10)).toBeCloseTo(11.012, 3);
    expect(at(2)).toBeCloseTo(7.722, 3);
    expect(at(0.9144)).toBeCloseTo(6.123, 3);
    expect(at(0.3048)).toBeCloseTo(3.877, 3);
    expect(at(0.04)).toBe(0);
    expect(at(0)).toBe(0);
    expect(at(-1)).toBe(0);
  });

  test('no wind, no field. No gusts, only the mean wind', () => {
    expect(createWind({ ...weather, speed: 0 })).toBeNull();
    const here = calm.at([0, 0, -20], 0);
    for (let i = 0; i < 20; i++) expect(calm.at([i * 13, i * -7, -20], i)).toEqual(here);
    expect(here[2]).toBe(0);
  });
});

describe('gusts', () => {
  test('are the same for the same seed and different for another one', () => {
    const place: Vec3 = [12, -40, -9];
    const at = (change: Partial<Weather>) => createWind({ ...weather, ...change })!.at(place, 3);
    expect(at({})).toEqual(at({}));
    const [one, two] = [at({ seed: 1 }), at({ seed: 2 })];
    for (let i = 0; i < 3; i++) expect(Math.abs(one[i] - two[i])).toBeGreaterThan(0.01);
  });

  test('travel with the wind and do not change on the way', () => {
    const gust = gusts(5);
    const travelled: Vec3 = [-20 * Math.cos(0.4), -20 * Math.sin(0.4), 0]; // 2 s at 10 m/s
    for (const place of [[0, 0, -3], [55, 20, -15], [-300, 140, -40]] as const) {
      const [before, after] = [gust(place, 4), gust(add(place, travelled), 6)];
      before.forEach((value, i) => expect(after[i]).toBeCloseTo(value, 9));
    }
  });

  /** Mean over many seeds of products of gusts at the start and `distance` further. */
  function statistics(height: number, heading: number, distances: number[], seeds = 20_000) {
    const [c, s] = [Math.cos(heading), Math.sin(heading)];
    // Along the flight, to the side and down.
    const turned = ([u, v, w]: Vec3): Vec3 => [c * u + s * v, c * v - s * u, w];
    const products = distances.map(() => [0, 0, 0]);
    for (let seed = 0; seed < seeds; seed++) {
      const gust = gusts(seed);
      const start = turned(gust([0, 0, -height]));
      distances.forEach((distance, n) => {
        const there = distance ? turned(gust([distance * c, distance * s, -height])) : start;
        for (let i = 0; i < 3; i++) products[n][i] += (start[i] * there[i]) / seeds;
      });
    }
    return products;
  }

  // A variance from 20 000 independent samples is off by sqrt(2 / 20 000) = 1 % (one sigma) and
  // its root by 0.5 %. The left out short and long waves take another 0.8 % at most.
  const RMS_TOLERANCE = 0.025;
  const expectRms = (variance: number, sigma: number) =>
    expect(Math.abs(Math.sqrt(variance) / sigma - 1)).toBeLessThan(RMS_TOLERANCE);

  test.each([
    ['with the wind', 0.4],
    ['across', 0.4 + Math.PI / 2],
    ['at an angle', 1.2],
  ])('have the size and length of Dryden in a flight %s', (_name, heading) => {
    const distances = [0, 10, 30, 90];
    const [here, ...further] = statistics(HIGH, heading, distances);
    expectRms(here[0], SIGMA.horizontal);
    expectRms(here[1], SIGMA.horizontal);
    expectRms(here[2], SIGMA.vertical);

    // Correlations that belong to the spectra: exp(-x / L) along the flight and
    // (1 - x / 2L) exp(-x / L) across it. The error of a correlation is 1 / sqrt(20 000) = 0.7 %.
    const across = (x: number, length: number) => (1 - x / (2 * length)) * Math.exp(-x / length);
    further.forEach((products, n) => {
      const x = distances[n + 1];
      const expected = [
        Math.exp(-x / LENGTH.horizontal),
        across(x, LENGTH.horizontal),
        across(x, LENGTH.vertical),
      ];
      for (let i = 0; i < 3; i++) expect(Math.abs(products[i] / here[i] - expected[i])).toBeLessThan(0.03);
    });
  });

  test('change over 10 m as much as Dryden says', () => {
    // How much two places differ, 2 (1 - correlation), shows small waves that a correlation near 1
    // hides. Waves under 1 m are missing on purpose and take 2 % of it, the statistics 1 % (sigma).
    const seeds = 20_000;
    const change = [0, 0, 0];
    for (let seed = 0; seed < seeds; seed++) {
      const gust = gusts(seed);
      const [a, b] = [gust([0, 0, -HIGH]), gust([10, 0, -HIGH])];
      for (let i = 0; i < 3; i++) change[i] += (a[i] - b[i]) ** 2 / seeds;
    }
    const decay = Math.exp(-10 / 93.6);
    const expected = [
      2 * SIGMA.horizontal ** 2 * (1 - decay),
      2 * SIGMA.horizontal ** 2 * (1 - (1 - 10 / 187.2) * decay),
      2 * SIGMA.vertical ** 2 * (1 - (1 - 10 / 30) * Math.exp(-10 / 15)),
    ];
    for (let i = 0; i < 3; i++) expect(Math.abs(change[i] / expected[i] - 1)).toBeLessThan(0.06);
  });

  test('neither create nor lose air', () => {
    const step = 1e-3;
    let [worst, total, samples] = [0, 0, 0];
    for (let seed = 0; seed < 30; seed++) {
      const { at } = createWind({ ...weather, seed })!;
      for (const height of [0.1, 1, 5, 15, 60]) {
        const place: Vec3 = [seed * 17, seed * -31, -height];
        const slope = (axis: number) => {
          const move = [0, 1, 2].map((i) => (i === axis ? step : 0)) as unknown as Vec3;
          const back = move.map((value) => -value) as unknown as Vec3;
          return (at(add(place, move), 2)[axis] - at(add(place, back), 2)[axis]) / (2 * step);
        };
        const slopes = [slope(0), slope(1), slope(2)];
        worst = Math.max(worst, Math.abs(slopes[0] + slopes[1] + slopes[2]));
        total += slopes.reduce((sum, value) => sum + value ** 2, 0);
        samples += 3;
      }
    }
    // Central differences are off by (k h)^2 / 6 = 7e-6 for the shortest wave.
    expect(worst).toBeLessThan(1e-4 * Math.sqrt(total / samples));
  });

  test('do not blow through the ground', () => {
    for (let seed = 0; seed < 50; seed++) {
      expect(Math.abs(gusts(seed)([seed * 9, seed * 4, 0], seed)[2])).toBeLessThan(1e-12);
      expect(Math.abs(gusts(seed)([seed * 9, seed * 4, 0.3], seed)[2])).toBeLessThan(1e-12);
    }
    const vertical = [0.3, 1, 3, 15].map((height) => Math.sqrt(statistics(height, 0, [0], 4000)[0][2]));
    for (let i = 1; i < vertical.length; i++) expect(vertical[i]).toBeGreaterThan(vertical[i - 1]);
    expect(vertical[0]).toBeLessThan(0.25);
    expect(vertical[3]).toBeGreaterThan(0.9);
  });

  test('are a bit stronger along the ground, where the blocked air has to go', () => {
    // Hunt and Graham: the stopped vertical motion adds half of its variance to each horizontal
    // direction (in isotropic turbulence that makes the known 3/2): sqrt(1.841^2 + 1 / 2) = 1.972.
    const [[along, across]] = statistics(0, 0, [0]);
    expectRms(along, 1.972);
    expectRms(across, 1.972);
  });

  test('grow with the setting', () => {
    const place: Vec3 = [5, 6, -10];
    const twice = createWind({ ...weather, gusts: 2 })!.at(place, 1);
    const mean = calm.at(place, 1);
    gusts(1)(place, 1).forEach((value, i) => expect(twice[i] - mean[i]).toBeCloseTo(2 * value, 12));
  });
});

test('changed weather comes slowly and then stays', () => {
  const [calm, windy] = [null, { at: () => [4, 0, 0] as Vec3 }];
  const { at } = changeWind(calm, windy, 10, 2);
  expect(at([0, 0, -5], 9)).toEqual([0, 0, 0]);
  expect(at([0, 0, -5], 11)).toEqual([2, 0, 0]);
  expect(at([0, 0, -5], 30)).toEqual([4, 0, 0]);
});
