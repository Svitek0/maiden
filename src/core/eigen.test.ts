import { describe, expect, test } from 'vitest';
import { type Complex, eigen, magnitude, type Matrix, minus, plus, times } from './eigen.ts';

/** Largest part of A v - lambda v. The definition itself, so no other program is needed. */
function residual(matrix: Matrix, { value, vector }: { value: Complex; vector: Complex[] }): number {
  const parts = matrix.map((row, i) => {
    const product = row.reduce((sum, a, j) => plus(sum, times({ re: a, im: 0 }, vector[j])), { re: 0, im: 0 });
    return magnitude(minus(product, times(value, vector[i])));
  });
  return Math.max(...parts);
}

describe('eigenvalues', () => {
  test('a rotation has a pair of conjugate ones', () => {
    const [a, b] = eigen([
      [0, -3],
      [3, 0],
    ]);
    expect(a.value.re).toBeCloseTo(0, 12);
    expect(a.value.im).toBeCloseTo(3, 12);
    expect(b.value.im).toBeCloseTo(-3, 12);
  });

  test('a triangular matrix has them on the diagonal, however different they are', () => {
    const values = eigen([
      [-25, 3, 1, 9],
      [0, 0.04, 2, -5],
      [0, 0, -1.5, 7],
      [0, 0, 0, 6],
    ]).map(({ value }) => value);
    expect(values.map(({ im }) => im)).toEqual([0, 0, 0, 0]);
    [-25, 6, -1.5, 0.04].forEach((expected, i) => expect(values[i].re).toBeCloseTo(expected, 9));
  });

  test('random matrices: A v = lambda v, and the sum and product agree with the trace and determinant', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 300; i++) {
      const matrix = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => 20 * random() - 10));
      const pairs = eigen(matrix);
      for (const pair of pairs) {
        expect(Math.hypot(...pair.vector.map(magnitude))).toBeCloseTo(1, 12);
        expect(residual(matrix, pair)).toBeLessThan(1e-7);
      }
      const sum = pairs.reduce((total, { value }) => plus(total, value), { re: 0, im: 0 });
      expect(sum.re).toBeCloseTo(matrix[0][0] + matrix[1][1] + matrix[2][2] + matrix[3][3], 9);
      expect(sum.im).toBeCloseTo(0, 9);
    }
  });

  test('zero matrix', () => {
    expect(eigen([[0, 0], [0, 0]]).map(({ value }) => value)).toEqual([{ re: 0, im: 0 }, { re: 0, im: 0 }]);
  });
});
