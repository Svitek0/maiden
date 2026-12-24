import { expect, test } from 'vitest';
import { CX, CY } from './lattice.ts';
import { AIR, circle, FIRST_WALL, LINKS, SOLID, wallsOf } from './walls.ts';

test('the distance to a circle is exact in every direction', () => {
  const [x0, y0, radius] = [20.3, 19.6, 7.4];
  const { cells, beside, links } = wallsOf(circle(x0, y0, radius, 4000), 40, 40);
  expect(beside.length).toBeGreaterThan(30);
  beside.forEach((cell, n) => {
    const [x, y] = [cell % 40, Math.floor(cell / 40)];
    expect(Math.hypot(x - x0, y - y0)).toBeGreaterThan(radius - 1e-3);
    expect(cells[cell]).toBe(FIRST_WALL + n);
    for (let i = 1; i <= LINKS; i++) {
      const way = links[n * LINKS + i - 1];
      const isInside = Math.hypot(x + CX[i] - x0, y + CY[i] - y0) < radius;
      if (isInside) expect(way).toBeGreaterThan(0);
      if (way > 0) expect(Math.hypot(x + way * CX[i] - x0, y + way * CY[i] - y0)).toBeCloseTo(radius, 2);
    }
  });
});

test('a tail thinner than one cell still stops the air', () => {
  // A plate a tenth of a cell thick between two rows. No cell is inside.
  const plate = [[10, 10.45], [25, 10.45], [25, 10.55], [10, 10.55]] as const;
  const { cells, links } = wallsOf(plate, 40, 20);
  expect(cells.includes(SOLID)).toBe(false);
  for (let x = 11; x < 25; x++) {
    const [below, above] = [cells[10 * 40 + x], cells[11 * 40 + x]];
    expect(below).not.toBe(AIR);
    expect(links[(below - FIRST_WALL) * LINKS + 1]).toBeCloseTo(0.45, 5); // north
    expect(links[(above - FIRST_WALL) * LINKS + 3]).toBeCloseTo(0.45, 5); // south
  }
});

test('a body that does not fit is refused', () => {
  expect(() => wallsOf(circle(20, 20, 19.5), 40, 40)).toThrow('does not fit');
});
