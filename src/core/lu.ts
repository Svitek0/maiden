/** Matrix factored as P * A = L * U. L (unit diagonal) and U share one row-major array. */
export interface LuFactors {
  size: number;
  values: Float64Array;
  /** Row of the original matrix that ended up in each place. */
  rowOrder: Int32Array;
}

/** Columns that are eliminated together. */
const BLOCK = 4;

/**
 * Gaussian elimination with row pivoting. Overwrites `matrix` (row-major, size x size).
 *
 * It takes four columns at a time. First only these columns are eliminated, then the rest of the
 * matrix gets all four changes in one pass. The numbers are the same as one by one, but most of the
 * time goes into reading and writing the memory and there is four times less of that.
 */
export function factorize(matrix: Float64Array, size: number): LuFactors {
  const rowOrder = Int32Array.from({ length: size }, (_, i) => i);

  for (let start = 0; start < size; start += BLOCK) {
    const end = Math.min(start + BLOCK, size);
    for (let k = start; k < end; k++) {
      let pivot = k;
      for (let i = k + 1; i < size; i++) {
        if (Math.abs(matrix[i * size + k]) > Math.abs(matrix[pivot * size + k])) pivot = i;
      }
      const pivotValue = matrix[pivot * size + k];
      if (!(Math.abs(pivotValue) > 0)) throw new Error('Matrix is singular');
      if (pivot !== k) {
        const row = matrix.slice(k * size, (k + 1) * size);
        matrix.copyWithin(k * size, pivot * size, (pivot + 1) * size);
        matrix.set(row, pivot * size);
        [rowOrder[k], rowOrder[pivot]] = [rowOrder[pivot], rowOrder[k]];
      }
      const kRow = k * size;
      for (let i = k + 1; i < size; i++) {
        const iRow = i * size;
        const factor = matrix[iRow + k] / pivotValue;
        matrix[iRow + k] = factor;
        for (let j = k + 1; j < end; j++) matrix[iRow + j] -= factor * matrix[kRow + j];
      }
    }
    if (end === size) break;
    // No more rows change places now, so the rows of the block can be finished to the right.
    for (let k = start; k < end; k++) {
      for (let i = k + 1; i < end; i++) {
        const factor = matrix[i * size + k];
        for (let j = end; j < size; j++) matrix[i * size + j] -= factor * matrix[k * size + j];
      }
    }
    const first = start * size;
    const second = first + size;
    const third = second + size;
    const fourth = third + size;
    for (let i = end; i < size; i++) {
      const iRow = i * size;
      const a = matrix[iRow + start];
      const b = matrix[iRow + start + 1];
      const c = matrix[iRow + start + 2];
      const d = matrix[iRow + start + 3];
      for (let j = end; j < size; j++) {
        matrix[iRow + j] -= a * matrix[first + j] + b * matrix[second + j] + c * matrix[third + j] + d * matrix[fourth + j];
      }
    }
  }
  return { size, values: matrix, rowOrder };
}

/** The whole inverse matrix. Worth it only when it is used thousands of times, see multiply. */
export function invert(factors: LuFactors): Float64Array {
  const { size } = factors;
  const inverse = new Float64Array(size * size);
  for (let j = 0; j < size; j++) {
    const column = solveLinear(factors, Float64Array.from({ length: size }, (_, i) => (i === j ? 1 : 0)));
    for (let i = 0; i < size; i++) inverse[i * size + j] = column[i];
  }
  return inverse;
}

/**
 * Matrix (row-major) times a vector, into `out`. An addition has to wait for the one before it, so
 * four rows at once take almost half the time of one after another.
 */
export function multiply(matrix: Float64Array, vector: Float64Array, out: Float64Array): void {
  const size = vector.length;
  let k = 0;
  for (; k < out.length - 3; k += 4) {
    const first = k * size;
    const second = first + size;
    const third = second + size;
    const fourth = third + size;
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    for (let j = 0; j < size; j++) {
      const value = vector[j];
      a += matrix[first + j] * value;
      b += matrix[second + j] * value;
      c += matrix[third + j] * value;
      d += matrix[fourth + j] * value;
    }
    out[k] = a;
    out[k + 1] = b;
    out[k + 2] = c;
    out[k + 3] = d;
  }
  for (; k < out.length; k++) {
    let sum = 0;
    for (let j = 0; j < size; j++) sum += matrix[k * size + j] * vector[j];
    out[k] = sum;
  }
}

/** Solves A x = rhs with an already factored A. */
export function solveLinear({ size, values, rowOrder }: LuFactors, rhs: Float64Array): Float64Array {
  const x = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    let sum = rhs[rowOrder[i]];
    for (let j = 0; j < i; j++) sum -= values[i * size + j] * x[j];
    x[i] = sum;
  }
  for (let i = size - 1; i >= 0; i--) {
    let sum = x[i];
    for (let j = i + 1; j < size; j++) sum -= values[i * size + j] * x[j];
    x[i] = sum / values[i * size + i];
  }
  return x;
}
