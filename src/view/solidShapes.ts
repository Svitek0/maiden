import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { Body, Face } from '../core/solids.ts';
import type { Vec3 } from '../core/vec3.ts';

// Bodies for the preview of the export. It draws the triangles that go to the file, not a copy of the design.

export interface BodyShape {
  skin: BufferGeometry;
  /** Edges of all faces, pairs of points. */
  lines: BufferGeometry;
}

export function bodyShape({ faces }: Body): BodyShape {
  const points: Vec3[] = [];
  const index: number[] = [];
  const lines: Vec3[] = [];
  for (const face of faces) {
    // Points are shared inside a face only: it looks smooth, and the edge to the next one stays sharp.
    const { corners, triangles, outline } = connect(face);
    index.push(...triangles.map((corner) => points.length + corner));
    points.push(...corners);
    lines.push(...outline.map((corner) => corners[corner]));
  }
  const skin = geometry(points).setIndex(index);
  skin.computeVertexNormals();
  return { skin, lines: geometry(lines) };
}

/** Finds which triangles touch. A side that only one of them has is on the edge of the face. */
function connect(face: Face): { corners: Vec3[]; triangles: number[]; outline: number[] } {
  const corners: Vec3[] = [];
  const known = new Map<string, number>();
  const numberOf = (point: Vec3) => {
    const key = point.map((value) => Math.round(value * 1e7)).join();
    const number = known.get(key) ?? corners.push(point) - 1;
    known.set(key, number);
    return number;
  };
  const triangles: number[] = [];
  const sides = new Map<string, { from: number; to: number; count: number }>();
  for (const triangle of face.triangles) {
    const numbers = triangle.map(numberOf);
    triangles.push(...numbers);
    numbers.forEach((from, i) => {
      const to = numbers[(i + 1) % 3];
      const key = from < to ? `${from},${to}` : `${to},${from}`;
      const side = sides.get(key) ?? { from, to, count: 0 };
      side.count++;
      sides.set(key, side);
    });
  }
  const outline = [...sides.values()].filter(({ count }) => count === 1).flatMap(({ from, to }) => [from, to]);
  return { corners, triangles, outline };
}

const geometry = (points: readonly Vec3[]): BufferGeometry =>
  new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points.flat(), 3));

/** Small places that nobody would see on the whole airplane. */
export type Detail = 'gap' | 'trailingEdge';

/** The outermost corner: of a control at its hinge, where the gap is, or of a surface at its trailing edge. */
export function spotOf(bodies: readonly Body[], detail: Detail): { place: Vec3; from: Vec3 } | null {
  const controls = bodies.filter(({ isControl }) => isControl);
  const isGap = detail === 'gap' && controls.length > 0;
  const vertices = (isGap ? controls : bodies).flatMap((body) => body.vertices);
  if (vertices.length === 0) return null;
  const range = (axis: 1 | 2) => {
    const values = vertices.map((vertex) => vertex[axis]);
    return { size: Math.max(...values) - Math.min(...values), end: Math.max(...values) };
  };
  const axis = range(1).size > range(2).size ? 1 : 2; // a fin alone stands upright
  const { end } = range(axis);
  const corners = vertices.filter((vertex) => end - vertex[axis] < 1e-6);
  const place = corners.reduce((best, corner) => ((isGap ? corner[0] < best[0] : corner[0] > best[0]) ? corner : best));
  // The gap is best seen from above, the thickness of the trailing edge from behind.
  const [aside, along] = isGap ? [0.8, 1] : [0.25, 0.5];
  return { place, from: axis === 1 ? [isGap ? 0.7 : 1, along, aside] : [isGap ? 0.7 : 1, aside, along] };
}
