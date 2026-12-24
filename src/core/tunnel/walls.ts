import { CX, CY, OPPOSITE } from './lattice.ts';

type Point = readonly [x: number, y: number];

/** What `cells` say. Anything from FIRST_WALL up is air next to a wall, with its own row in `links`. */
export const AIR = 0;
export const SOLID = 1;
export const FIRST_WALL = 2;
/** Directions that can hit something, all but rest. */
export const LINKS = 8;

/** A body in the grid. */
export interface Walls {
  cells: Uint32Array;
  /** Cells next to a wall. */
  beside: Uint32Array;
  /**
   * For each of them and each direction how far the wall is, as a part of the way to the next cell.
   * Zero means there is no wall.
   */
  links: Float32Array;
  /** Rows of the grid the body reaches into, for sending only those to the graphics card. */
  rows: readonly [first: number, end: number];
}

export const noWalls = (width: number, height: number): Walls => ({
  cells: new Uint32Array(width * height),
  beside: new Uint32Array(0),
  links: new Float32Array(0),
  rows: [0, 0],
});

/** Where the way from `from` by (dx, dy) crosses the edge from a to b, from 0 to 1, or null. */
function crossing(fromX: number, fromY: number, dx: number, dy: number, a: Point, b: Point): number | null {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const across = dx * ey - dy * ex;
  if (across === 0) return null;
  const ax = a[0] - fromX;
  const ay = a[1] - fromY;
  const way = (ax * ey - ay * ex) / across;
  const edge = (ax * dy - ay * dx) / across;
  return way >= 0 && way <= 1 && edge >= 0 && edge <= 1 ? way : null;
}

/** Puts a closed outline into the grid. The outline is in cells, whole numbers are their middles. */
export function wallsOf(outline: readonly Point[], width: number, height: number): Walls {
  const cells = new Uint32Array(width * height);
  const xs = outline.map(([x]) => x);
  const ys = outline.map(([, y]) => y);
  const [left, right] = [Math.floor(Math.min(...xs)) - 1, Math.ceil(Math.max(...xs)) + 1];
  const [bottom, top] = [Math.floor(Math.min(...ys)) - 1, Math.ceil(Math.max(...ys)) + 1];
  if (left < 2 || right > width - 3 || bottom < 1 || top > height - 2) throw new Error('The body does not fit into the tunnel');
  const edges = outline.map((a, i) => [a, outline[(i + 1) % outline.length]] as const);

  for (let y = bottom; y <= top; y++) {
    const cuts = edges
      .filter(([a, b]) => a[1] > y !== b[1] > y)
      .map(([a, b]) => a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      .sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      for (let x = Math.ceil(cuts[i]); x <= cuts[i + 1]; x++) cells[y * width + x] = SOLID;
    }
  }

  // Goes along the outline, not through solid cells: a thin tail can pass between two cells and hit neither.
  const found = new Map<number, Float32Array>();
  for (const [a, b] of edges) {
    for (let y = Math.floor(Math.min(a[1], b[1])) - 1; y <= Math.max(a[1], b[1]) + 1; y++) {
      for (let x = Math.floor(Math.min(a[0], b[0])) - 1; x <= Math.max(a[0], b[0]) + 1; x++) {
        const cell = y * width + x;
        if (cells[cell] === SOLID) continue;
        for (let i = 1; i <= LINKS; i++) {
          const way = crossing(x, y, CX[i], CY[i], a, b);
          if (way === null) continue;
          const row = found.get(cell) ?? new Float32Array(LINKS);
          found.set(cell, row);
          // Zero stands for no wall, so a cell right on the wall gets the smallest distance instead.
          row[i - 1] = Math.min(row[i - 1] || 1, Math.max(way, 1e-3));
        }
      }
    }
  }

  const beside = Uint32Array.from(found.keys()).sort();
  const links = new Float32Array(beside.length * LINKS);
  beside.forEach((cell, n) => {
    const row = found.get(cell)!;
    for (let i = 1; i <= LINKS; i++) {
      const next = cell + CX[i] + CY[i] * width;
      if (cells[next] === SOLID && row[i - 1] === 0) row[i - 1] = 0.5; // lost to rounding at a corner
    }
    links.set(row, n * LINKS);
  });
  beside.forEach((cell, n) => {
    for (let i = 1; i <= LINKS; i++) {
      const behind = cell - CX[i] - CY[i] * width;
      const isShut = cells[behind] === SOLID || links[n * LINKS + OPPOSITE[i] - 1] > 0;
      const way = links[n * LINKS + i - 1];
      // A near wall needs one more cell of air behind. Without it the plain half way bounce is used.
      if (way > 0 && way < 0.5 && isShut) links[n * LINKS + i - 1] = 0.5;
    }
  });
  beside.forEach((cell, n) => (cells[cell] = FIRST_WALL + n));
  return { cells, beside, links, rows: [bottom, top + 1] };
}

/** Points of a circle, for the checks against a cylinder. */
export const circle = (x: number, y: number, radius: number, count = 400): Point[] =>
  Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  });
