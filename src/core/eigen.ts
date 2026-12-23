// Eigenvalues of a small real matrix: A v = lambda v. The method is written out in docs/notes.md.

export interface Complex {
  re: number;
  im: number;
}

export interface EigenPair {
  value: Complex;
  vector: Complex[];
}

export type Matrix = readonly (readonly number[])[];

export const plus = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });
export const minus = (a: Complex, b: Complex): Complex => ({ re: a.re - b.re, im: a.im - b.im });
export const times = (a: Complex, b: Complex): Complex => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
export const over = (a: Complex, b: Complex): Complex => {
  const size = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / size, im: (a.im * b.re - a.re * b.im) / size };
};
export const magnitude = ({ re, im }: Complex): number => Math.hypot(re, im);
const real = (re: number): Complex => ({ re, im: 0 });

/**
 * Meant for the 4 x 4 matrices of flight dynamics. The polynomial loses digits for large ones.
 * Values come from the fastest to the slowest. Of two conjugate ones the positive is first.
 */
export function eigen(matrix: Matrix): EigenPair[] {
  const { coefficients, terms } = faddeevLeVerrier(matrix);
  return roots(coefficients)
    .sort((a, b) => magnitude(b) - magnitude(a) || b.im - a.im)
    .map((value) => ({ value, vector: eigenvector(terms, value) }));
}

/**
 * Faddeev-LeVerrier: det(xI - A) = x^n + c1 x^(n-1) + ... + cn, using only products and traces.
 * On the way it makes the terms of adj(xI - A) = M1 x^(n-1) + M2 x^(n-2) + ... + Mn.
 */
function faddeevLeVerrier(a: Matrix): { coefficients: number[]; terms: Matrix[] } {
  const n = a.length;
  const coefficients: number[] = [];
  const terms: Matrix[] = [];
  let term: Matrix = a.map((row, i) => row.map((_, j) => (i === j ? 1 : 0)));
  for (let k = 1; k <= n; k++) {
    terms.push(term);
    const product = multiply(a, term);
    const c = -product.reduce((trace, row, i) => trace + row[i], 0) / k;
    coefficients.push(c);
    term = product.map((row, i) => row.map((value, j) => (i === j ? value + c : value)));
  }
  return { coefficients, terms };
}

const multiply = (a: Matrix, b: Matrix): Matrix =>
  a.map((row) => b[0].map((_, j) => row.reduce((sum, value, k) => sum + value * b[k][j], 0)));

/**
 * All roots of x^n + c1 x^(n-1) + ... at once. Durand-Kerner is Newton's method in which every
 * root is divided out of the polynomial by the present guesses of the others.
 */
function roots(coefficients: readonly number[]): Complex[] {
  const n = coefficients.length;
  // No root is larger than this.
  const size = 2 * Math.max(...coefficients.map((c, i) => Math.abs(c) ** (1 / (i + 1))));
  if (size === 0) return coefficients.map(() => real(0));
  // Uneven angles, so that no two guesses are conjugate. Such a pair could never become two real roots.
  let guesses = coefficients.map((_, i): Complex => {
    const angle = (2 * Math.PI * i) / n + 0.4;
    return { re: (size / 2) * Math.cos(angle), im: (size / 2) * Math.sin(angle) };
  });
  for (let step = 0; step < 200; step++) {
    let change = 0;
    guesses = guesses.map((x, i) => {
      const value = coefficients.reduce((sum, c) => plus(times(sum, x), real(c)), real(1));
      const others = guesses.reduce((product, other, j) => (j === i ? product : times(product, minus(x, other))), real(1));
      const move = over(value, others);
      if (!Number.isFinite(move.re + move.im)) return x;
      change = Math.max(change, magnitude(move) / (magnitude(x) + 1e-12 * size));
      return minus(x, move);
    });
    if (change < 1e-14) break;
  }
  // The coefficients are real, so an imaginary part this small is only rounding.
  return guesses.map((x) => (Math.abs(x.im) < 1e-7 * magnitude(x) ? real(x.re) : x));
}

/**
 * (A - xI) adj(xI - A) = -det(xI - A) I, which is zero for an eigenvalue x. So every column of
 * the adjugate is an eigenvector, and the longest one has the least rounding error.
 */
function eigenvector(terms: readonly Matrix[], value: Complex): Complex[] {
  const columns = terms[0].map((_, j) =>
    terms[0].map((_, i) => terms.reduce((sum, term) => plus(times(sum, value), real(term[i][j])), real(0))),
  );
  const length = (column: Complex[]) => Math.hypot(...column.map(magnitude));
  const longest = columns.reduce((best, column) => (length(column) > length(best) ? column : best));
  const size = length(longest);
  return longest.map(({ re, im }) => ({ re: re / size, im: im / size }));
}
