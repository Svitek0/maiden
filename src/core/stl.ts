import type { Body } from './solids.ts';
import { cross, norm, scale, sub } from './vec3.ts';

/**
 * Bodies as triangles, for 3D printing. Binary STL: 80 bytes of anything, the number of triangles,
 * and for each one its normal and three corners. It has no units, printers take millimetres.
 */
export function stlFile(bodies: readonly Body[]): Uint8Array<ArrayBuffer> {
  const triangles = bodies.flatMap(({ faces }) => faces.flatMap((face) => face.triangles));
  const file = new DataView(new ArrayBuffer(84 + 50 * triangles.length));
  file.setUint32(80, triangles.length, true);
  triangles.forEach(([a, b, c], i) => {
    const across = cross(sub(b, a), sub(c, a));
    const normal = scale(across, 1 / (norm(across) || 1));
    const numbers = [normal, ...[a, b, c].map((point) => scale(point, 1000))].flat();
    numbers.forEach((value, j) => file.setFloat32(84 + 50 * i + 4 * j, value, true));
  });
  return new Uint8Array(file.buffer);
}
