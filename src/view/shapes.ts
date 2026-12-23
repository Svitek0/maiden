import {
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  Color,
  type ColorRepresentation,
  Float32BufferAttribute,
  MeshLambertMaterial,
  SRGBColorSpace,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vec3 } from '../core/vec3.ts';
import { toView } from './flightPose.ts';

// Tools that the scenery is built with. View axes: x south, y east, z up.

/** On the ground, view axes. */
export type Point = readonly [x: number, y: number];

/** Direction to the sun: from the southwest, behind the pilot who looks along the runway. */
export const SUN: Vec3 = [1, -0.9, 2];

/** North, east and up to the axes of the view. */
export const place = (north: number, east: number, up = 0): Vec3 => toView([north, east, -up]);

/** Repeatable, so the field always looks the same. */
export function randomNumbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** One color for a whole shape. Also drops what mergeGeometries would not find in all shapes. */
export function painted(shape: BufferGeometry, color: ColorRepresentation): BufferGeometry {
  const flat = shape.index ? shape.toNonIndexed() : shape;
  flat.deleteAttribute('uv');
  flat.computeVertexNormals(); // separate triangles, so every face is flat
  return flat.setAttribute('color', colors(flat.getAttribute('position').count, () => new Color(color)));
}

export function colors(count: number, colorOf: (i: number) => Color): Float32BufferAttribute {
  const values = new Float32Array(3 * count);
  for (let i = 0; i < count; i++) colorOf(i).toArray(values, 3 * i);
  return new Float32BufferAttribute(values, 3);
}

export function merged(shapes: BufferGeometry[]): BufferGeometry {
  const result = mergeGeometries(shapes);
  for (const shape of shapes) shape.dispose();
  return result;
}

/** Stands on `up`, with its length from north to south. */
export function box(north: number, east: number, [length, width, height]: Vec3, color: number, up = 0): BufferGeometry {
  const shape = new BoxGeometry(length, width, height);
  shape.translate(...place(north, east, up + height / 2));
  return painted(shape, color);
}

/** Outline of the shadow that a shape throws on the ground. Exact for shapes without hollows. */
export function shadowOf(shape: BufferGeometry): Point[] {
  const position = shape.getAttribute('position');
  const points = Array.from({ length: position.count }, (_, i): Point => {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    return [x - (z * SUN[0]) / SUN[2], y - (z * SUN[1]) / SUN[2]];
  }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  // Convex hull, first one side of it and then the other one (Andrew's monotone chain).
  const side = (list: Point[]) => {
    const hull: Point[] = [];
    for (const [x, y] of list) {
      for (;;) {
        const [a, b] = hull.slice(-2);
        if (!b || (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) > 1e-9) break;
        hull.pop();
      }
      hull.push([x, y]);
    }
    return hull.slice(0, -1);
  };
  return [...side(points), ...side(points.reverse())];
}

export function picture(size: number, draw: (context: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser cannot draw on a canvas');
  draw(context);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Round spot that fades to nothing. The color is `r, g, b`, `halfway` is the share left at half of the radius. */
export function softSpot(
  context: CanvasRenderingContext2D,
  [x, y, radius]: Vec3,
  color: string,
  alpha: number,
  halfway = 0.55,
): void {
  const spot = context.createRadialGradient(x, y, 0, x, y, radius);
  spot.addColorStop(0, `rgba(${color}, ${alpha})`);
  spot.addColorStop(0.5, `rgba(${color}, ${alpha * halfway})`);
  spot.addColorStop(1, `rgba(${color}, 0)`);
  context.fillStyle = spot;
  context.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

/** Wins over the grass although it is nearly at the same height. */
export const ON_GROUND = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };

export const onGround = (options: ConstructorParameters<typeof MeshLambertMaterial>[0]) =>
  new MeshLambertMaterial({ ...options, ...ON_GROUND });
