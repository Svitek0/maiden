import {
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Matrix4,
  Shape,
  Vector2,
  Vector3,
} from 'three';
import type { Vec3 } from '../core/vec3.ts';
import { box, merged, painted, place } from './shapes.ts';

export interface House {
  north: number;
  east: number;
  /** Of the walls: along the ridge, across it and up to the eaves [m]. */
  size: Vec3;
  /** Height of the ridge above the eaves. */
  ridge: number;
  walls: number;
  tiles: number;
  /** The ridge goes from north to south, or from east to west when turned. */
  isTurned?: boolean;
}

/** How far the roof reaches over the walls [m]. */
const EAVES = 0.5;
const ROOF_THICKNESS = 0.2;

/** Walls that go up to the ridge at both ends, and a gable roof that lies on them. */
export function house({ north, east, size, ridge, walls, tiles, isTurned }: House): Record<'walls' | 'roof', BufferGeometry> {
  const [length, width, height] = size;
  const side = width / 2;
  const top = height + ridge;
  const eaves = height - (ridge / side) * EAVES; // the slope goes on below the top of the walls
  const reach = side + EAVES;
  const finish = (shape: BufferGeometry, color: number) => {
    if (isTurned) shape.rotateZ(Math.PI / 2);
    return painted(shape.translate(...place(north, east)), color);
  };
  return {
    walls: finish(pulled([[-side, 0], [side, 0], [side, height], [0, top], [-side, height]], length), walls),
    roof: finish(
      pulled(
        [
          [-reach, eaves],
          [0, top],
          [reach, eaves],
          [reach, eaves + ROOF_THICKNESS],
          [0, top + ROOF_THICKNESS],
          [-reach, eaves + ROOF_THICKNESS],
        ],
        length + 2 * EAVES,
      ),
      tiles,
    ),
  };
}

/** An outline of points across and up, pulled along the ridge. */
function pulled(outline: [across: number, up: number][], length: number): BufferGeometry {
  const shape = new ExtrudeGeometry(new Shape(outline.map((point) => new Vector2(...point))), {
    depth: length,
    bevelEnabled: false,
  });
  shape.translate(0, 0, -length / 2);
  // Three.js draws the outline in x and y and pulls it along z. Here they are east, up and south.
  return shape.applyMatrix4(new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, 1), new Vector3(1, 0, 0)));
}

export const HUT: House = { north: 22, east: 64, size: [7, 5, 2.7], ridge: 1.7, walls: 0xcaa77c, tiles: 0x7a5645 };
export const FARM: readonly House[] = [
  { north: 40, east: -200, size: [34, 14, 6], ridge: 5, walls: 0xeceae0, tiles: 0x8b5a48 },
  { north: 71, east: -208, size: [16, 10, 4.5], ridge: 3.6, walls: 0xeceae0, tiles: 0x6c6660, isTurned: true },
];

/** The hut, cars of the pilots and the farm. One shape for each, so each can throw its shadow. */
export function buildings(): BufferGeometry[] {
  const [hut, barn, shed] = [HUT, ...FARM].map((plan) => Object.values(house(plan)));
  const door = 0x5d4a3a;
  const glass = 0x49606b;
  hut.push(box(22, 61.45, [1.1, 0.1, 2], door), box(24.2, 61.45, [1, 0.1, 0.9], glass, 1));
  barn.push(box(40, -192.95, [5, 0.1, 4.4], door));
  for (const north of [27, 32, 48, 53]) barn.push(box(north, -192.95, [2, 0.1, 1.4], glass, 2.2));
  shed.push(box(71, -199.95, [3.4, 0.1, 3.4], door));

  const silo = new CylinderGeometry(4.5, 4.5, 19, 20);
  silo.rotateX(Math.PI / 2);
  silo.translate(...place(10, -205, 9.5));
  const siloTop = new ConeGeometry(4.8, 3.5, 20);
  siloTop.rotateX(Math.PI / 2);
  siloTop.translate(...place(10, -205, 20.75));

  return [
    merged(hut),
    merged(barn),
    merged(shed),
    merged([painted(silo, 0xc9d2d4), painted(siloTop, 0x93a0a5)]),
    car(31, 62.5, 0xa63d35),
    car(34.2, 63, 0x3f5f80),
  ];
}

/** With its nose to the runway. */
function car(north: number, east: number, color: number): BufferGeometry {
  const wheels = [-1.3, 1.3].map((along) => box(north, east + along, [1.72, 0.64, 0.64], 0x2b2f31));
  return merged([
    ...wheels,
    box(north, east, [1.8, 4.3, 0.6], color, 0.35),
    box(north, east + 0.35, [1.5, 2.3, 0.55], 0x33434c, 0.95),
    box(north, east + 0.35, [1.52, 2, 0.06], color, 1.48),
  ]);
}
