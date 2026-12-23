import { expect, test } from 'vitest';
import { segments } from './throwsView.ts';

test('a path becomes pieces with both ends, seen from the south with z up', () => {
  // North, east and down, two paths of three and two points.
  const paths = [Float32Array.from([0, 0, -2, 10, 1, -3, 20, 2, -4]), Float32Array.from([0, 0, -2, 5, -5, -1])];
  const x = [0, -10, -10, -20, 0, -5];
  const y = [0, 1, 1, 2, 0, -5];
  const z = [2, 3, 3, 4, 2, 1];
  const found = [...segments(paths)].map((value) => value + 0);
  expect(found).toEqual(x.flatMap((value, i) => [value, y[i], z[i]]));
});
