import { describe, expect, test } from 'vitest';
import { factorize, solveLinear } from './lu.ts';

describe('lu', () => {
  test('solves a system that needs a row swap', () => {
    // 2y = 4, 3x + y = 5
    const x = solveLinear(factorize(Float64Array.from([0, 2, 3, 1]), 2), Float64Array.from([4, 5]));
    expect([...x]).toEqual([1, 2]);
  });

  test('one factorization serves several right-hand sides', () => {
    const size = 40;
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
    const matrix = Float64Array.from({ length: size * size }, random);
    const factors = factorize(matrix.slice(), size);
    for (let run = 0; run < 3; run++) {
      const expected = Float64Array.from({ length: size }, random);
      const rhs = Float64Array.from({ length: size }, (_, i) =>
        expected.reduce((sum, value, j) => sum + matrix[i * size + j] * value, 0),
      );
      solveLinear(factors, rhs).forEach((value, i) => expect(value).toBeCloseTo(expected[i], 10));
    }
  });

  test('reports a singular matrix', () => {
    expect(() => factorize(Float64Array.from([1, 2, 2, 4]), 2)).toThrow('singular');
  });
});
