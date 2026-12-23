import {
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  OctahedronGeometry,
  Quaternion,
  Vector3,
} from 'three';
import type { Vec3 } from '../core/vec3.ts';
import { merged, painted, place } from './shapes.ts';

export interface Tree {
  north: number;
  east: number;
  height: number;
  isConifer: boolean;
  /** Width against the usual one. */
  slim?: number;
}

/** From the trunk to the end of the branches [m]. */
export const spreadOf = ({ height, isConifer, slim = 1 }: Tree): number => (isConifer ? 0.2 : 0.38) * height * slim;

/** The trees that a pilot knows the directions by, and a few more around the field. */
export function airfieldTrees(random: () => number): Tree[] {
  const near = (north: number, east: number, spread: number, height: number, isConifer = false): Tree => ({
    north: north + (random() - 0.5) * spread,
    east: east + (random() - 0.5) * spread,
    height: height * (0.75 + 0.5 * random()),
    isConifer,
  });
  const forest: Tree[] = [];
  // The forest in the south.
  for (let i = 0; i < 400; i++) {
    const tree = near(-153 - 130 * random(), -170 + 340 * random(), 0, 15, true);
    const isFree = forest.every(({ north, east }) => Math.hypot(north - tree.north, east - tree.east) > 7);
    if (isFree) forest.push(tree);
  }
  const trees = [...forest];
  // Small groups on the way to the mountain.
  for (const [north, east] of [[150, -95], [210, -170], [260, -120]]) {
    for (let i = 0; i < 5; i++) trees.push(near(north, east, 26, 10, true));
  }
  // A row of poplars across the end of the runway.
  for (let i = 0; i < 11; i++) trees.push({ ...near(235, -75 + 15 * i, 3, 21), slim: 0.42 });
  // The orchard behind the hut.
  for (let row = 0; row < 4; row++) for (let i = 0; i < 9; i++) trees.push(near(-45 + 14 * i, 125 + 15 * row, 3, 5.5));
  // Single ones by the hut, by the farm and around the field.
  const single = [
    [44, 77], [8, 75], [60, -170], [-15, -185], [92, -188],
    [95, 78], [150, 60], [120, 210], [-60, 65], [-90, 48], [-70, -45], [-110, -110],
  ];
  for (const [north, east] of single) trees.push(near(north, east, 8, 9));
  return trees;
}

function trunk(height: number, radius: number, sides: number): BufferGeometry {
  const shape = new CylinderGeometry(radius * 0.7, radius, height, sides, 1, true);
  shape.rotateX(Math.PI / 2);
  shape.translate(0, 0, height / 2);
  return painted(shape, 0x7b6550);
}

function cone(radius: number, height: number, bottom: number, color: number, sides: number): BufferGeometry {
  const shape = new ConeGeometry(radius, height, sides);
  shape.rotateX(Math.PI / 2);
  shape.translate(0, 0, bottom + height / 2);
  return painted(shape, color);
}

function ball(shape: BufferGeometry, [x, y, z]: Vec3, color: number): BufferGeometry {
  shape.scale(1, 1, 1.15);
  shape.translate(x, y, z);
  return painted(shape, color);
}

/** One meter high. The rough ones are for trees that stay far away. */
export function treeShape(isConifer: boolean, isRough = false): BufferGeometry {
  const sides = isRough ? 5 : 9;
  if (isConifer) {
    return merged([
      trunk(0.2, 0.025, isRough ? 3 : 6),
      cone(0.2, 0.5, 0.14, 0x47694f, sides),
      cone(0.155, 0.42, 0.36, 0x4f7456, sides),
      cone(0.1, 0.32, 0.68, 0x587e5d, sides),
    ]);
  }
  if (isRough) {
    return merged([
      trunk(0.4, 0.03, 3),
      ball(new IcosahedronGeometry(0.32), [0.02, 0.02, 0.61], 0x6f9455),
      ball(new OctahedronGeometry(0.25), [-0.14, -0.13, 0.72], 0x7a9f5d),
    ]);
  }
  return merged([
    trunk(0.4, 0.03, 6),
    ball(new IcosahedronGeometry(0.29, 1), [0, 0, 0.62], 0x6f9455),
    ball(new IcosahedronGeometry(0.2, 1), [0.14, 0.12, 0.5], 0x668b50),
    ball(new IcosahedronGeometry(0.18, 1), [-0.12, -0.13, 0.75], 0x7a9f5d),
  ]);
}

export function placeOfTree({ north, east, height, slim = 1 }: Tree, turn: number): Matrix4 {
  const size = new Vector3(height * slim, height * slim, height);
  const upright = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), turn);
  return new Matrix4().compose(new Vector3(...place(north, east)), upright, size);
}

export function planted(trees: readonly Tree[], random: () => number): InstancedMesh[] {
  return [true, false].map((isConifer) => {
    const list = trees.filter((tree) => tree.isConifer === isConifer);
    const mesh = new InstancedMesh(treeShape(isConifer), new MeshLambertMaterial({ vertexColors: true }), list.length);
    list.forEach((tree, i) => {
      mesh.setMatrixAt(i, placeOfTree(tree, random() * 2 * Math.PI));
      mesh.setColorAt(i, new Color().setScalar(0.85 + 0.3 * random()));
    });
    return mesh;
  });
}
