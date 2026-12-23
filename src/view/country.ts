import {
  type BufferGeometry,
  type CanvasTexture,
  type Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  RepeatWrapping,
  type Vector3,
} from 'three';
import type { Vec3 } from '../core/vec3.ts';
import { type House, house } from './buildings.ts';
import { merged, painted, picture, place, type Point, shadowOf, softSpot, SUN } from './shapes.ts';
import { placeOfTree, spreadOf, type Tree, treeShape } from './trees.ts';

// The land around the airfield: fields, roads, rows of trees and a few farms. It is one square that
// repeats to all sides, so nobody ever flies to its end. The ground is flat at height 0, as in the
// simulation. In the middle of the square is the meadow with the airfield.

/** Side of the square that repeats [m]. A whole number of pictures of the grass. */
export const PERIOD = 2040;
/** Half of the side of the drawn ground. It ends deep in the haze, wherever in the square the eye is. */
export const REACH = 2.5 * PERIOD;
/** Side of one picture of the grass [m]. */
const TUFTS = 12;

const CELLS = 6;
const CELL = PERIOD / CELLS;
/** Lines of the grid with a road. They are straight: one goes north 340 m east of the pilot, one goes east. */
const ROADS = { row: 1, column: 4 };
const ROAD_WIDTH = 5;

/** Four corners. The furrows go from the first one to the second one. */
interface Field {
  corners: [Point, Point, Point, Point];
  crop: Crop;
}

type Crop = keyof typeof crops;
const crops = {
  wheat: '#d9cc7c',
  stubble: '#cdbb86',
  soil: '#b79f7d',
  barley: '#c8cf8b',
  clover: '#839f58',
  meadow: '#8c9e5f',
};

export interface Country {
  fields: Field[];
  roads: [Point, Point][];
  /** Middles of small woods. */
  woods: Point[];
  trees: Tree[];
  houses: House[];
  bales: Point[];
}

const between = ([ax, ay]: Point, [bx, by]: Point, t: number): Point => [ax + (bx - ax) * t, ay + (by - ay) * t];
const distance = ([ax, ay]: Point, [bx, by]: Point): number => Math.hypot(bx - ax, by - ay);

/** What is where in the square that repeats. Its middle is at the origin. */
export function planCountry(random: () => number): Country {
  const wrapped = (i: number) => ((i % CELLS) + CELLS) % CELLS;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const shifts = Array.from({ length: CELLS ** 2 }, (): Point => [80 * (random() - 0.5), 80 * (random() - 0.5)]);
  /** Corner of the grid, moved a little. The last ones are the first ones again. */
  const corner = (i: number, j: number): Point => {
    const [dx, dy] = shifts[wrapped(i) * CELLS + wrapped(j)];
    return [
      (i - CELLS / 2) * CELL + (wrapped(i) === ROADS.row ? 0 : dx),
      (j - CELLS / 2) * CELL + (wrapped(j) === ROADS.column ? 0 : dy),
    ];
  };
  const isAirfield = (i: number, j: number) => [i, j].every((k) => wrapped(k) === 2 || wrapped(k) === 3);
  const treeAt = ([x, y]: Point, height: number, isConifer = false): Tree => ({
    north: -x,
    east: y,
    height: height * (0.7 + 0.6 * random()),
    isConifer,
  });

  const country: Country = {
    fields: [],
    roads: [],
    woods: [[-560, -470], [520, 760], [850, -330], [-250, 830]],
    trees: [],
    houses: [
      // Two farms by the road and one in the west, far enough not to be taken for the one of the airfield.
      { north: 900, east: 385, size: [14, 9, 4.5], ridge: 3.6, walls: 0xf0e6cf, tiles: 0x9a4f3c },
      { north: 878, east: 392, size: [24, 11, 5], ridge: 4, walls: 0xd8cdb8, tiles: 0x7a5645, isTurned: true },
      { north: -760, east: 372, size: [13, 9, 4.5], ridge: 3.6, walls: 0xeceae0, tiles: 0x8b5a48, isTurned: true },
      { north: -782, east: 380, size: [18, 10, 4.5], ridge: 3.6, walls: 0xb98f68, tiles: 0x6c6660 },
      { north: 130, east: -850, size: [13, 9, 4.5], ridge: 3.6, walls: 0xe9dcc0, tiles: 0x9a4f3c, isTurned: true },
      { north: 154, east: -860, size: [22, 11, 5], ridge: 4, walls: 0xeceae0, tiles: 0x7a5645 },
    ],
    bales: [],
  };
  for (let i = 0; i < CELLS; i++) {
    for (let j = 0; j < CELLS; j++) {
      const corners = [corner(i, j), corner(i, j + 1), corner(i + 1, j + 1), corner(i + 1, j)] as const;
      if (!isAirfield(i, j)) country.fields.push(...split(corners));

      // Every line of the grid once: the ones that start in this corner.
      for (const [end, neighbor, isRoad] of [
        [corners[1], [i - 1, j], i === ROADS.row],
        [corners[3], [i, j - 1], j === ROADS.column],
      ] as const) {
        if (isRoad) country.roads.push([corners[0], end]);
        if (isAirfield(i, j) && isAirfield(neighbor[0], neighbor[1])) continue;
        if (random() < 0.6) country.trees.push(...row(corners[0], end, isRoad ? ROAD_WIDTH / 2 + 4 : 0));
      }
    }
  }
  for (const center of country.woods) {
    const isConifer = random() < 0.5;
    for (let i = 0; i < 34; i++) {
      const [angle, away] = [random() * 2 * Math.PI, 55 * Math.sqrt(random())];
      const spot: Point = [center[0] + away * Math.cos(angle), center[1] + away * Math.sin(angle)];
      country.trees.push(treeAt(spot, 13, isConifer));
    }
  }
  return country;

  /** One to three fields side by side. */
  function split([a, b, c, d]: readonly [Point, Point, Point, Point]): Field[] {
    const parts = 1 + Math.floor(random() * 3);
    // The other way around the furrows go from north to south.
    const [p, q, r, s] = random() < 0.5 ? [a, b, c, d] : [b, c, d, a];
    let last: Crop | null = null;
    return Array.from({ length: parts }, (_, k) => {
      const crop = pick((Object.keys(crops) as Crop[]).filter((name) => name !== last));
      last = crop;
      const [from, to] = [k / parts, (k + 1) / parts];
      const corners: Field['corners'] = [between(p, s, from), between(q, r, from), between(q, r, to), between(p, s, to)];
      if (crop === 'stubble') {
        for (let n = 0; n < 8; n++) {
          const [along, across] = [0.1 + 0.8 * random(), 0.15 + 0.7 * random()];
          country.bales.push(between(between(corners[0], corners[1], along), between(corners[3], corners[2], along), across));
        }
      }
      return { corners, crop };
    });
  }

  /** Trees along a line, `aside` from it, with free ends for the crossings. */
  function row(from: Point, to: Point, aside: number): Tree[] {
    const length = distance(from, to);
    const right: Point = [(-(to[1] - from[1]) / length) * aside, ((to[0] - from[0]) / length) * aside];
    const trees: Tree[] = [];
    for (let along = 16; along < length - 16; along += aside ? 28 : 14 + 30 * random()) {
      const [x, y] = between(from, to, along / length);
      const loose = aside ? 0 : 3 * (random() - 0.5);
      trees.push(treeAt([x + right[0] + loose, y + right[1] + loose], aside ? 9 : 7));
    }
    return trees;
  }
}

/** The square that is closest to the eye, along one axis. */
export const nearestSquare = (eye: number): number => PERIOD * Math.round(eye / PERIOD);

/** Ground without an end, and everything that stands on it outside of the airfield. */
export class Land {
  readonly objects = new Group();

  /** `light` is what falls on flat ground, `tufts` is the grass from close up. */
  constructor(random: () => number, tufts: CanvasTexture, light: Color) {
    const country = planCountry(random);
    const shape = inMeters(new PlaneGeometry(2 * REACH, 2 * REACH, 24, 24));
    // The light is the same everywhere on flat ground, so all that is left is a product of two
    // pictures. That is what Three.js does with a light map.
    const material = new MeshBasicMaterial({ color: light, map: fromAbove(country, random), lightMap: tufts });
    this.objects.add(new Mesh(shape, material), standing(country, random));
  }

  /** Goes with the eye by whole squares, which cannot be seen. */
  follow({ x, y }: Vector3): void {
    this.objects.position.set(nearestSquare(x), nearestSquare(y), 0);
  }
}

/** Pictures of the ground have their size in meters, so that all of them fit together. */
export function inMeters(shape: BufferGeometry): BufferGeometry {
  const position = shape.getAttribute('position');
  const uv = new Float32Array(2 * position.count);
  for (let i = 0; i < position.count; i++) uv.set([position.getX(i), position.getY(i)], 2 * i);
  return shape.setAttribute('uv', new Float32BufferAttribute(uv, 2));
}

/** Small tufts of grass, brighter and darker than the color under them. Its copies join at the edges. */
export function grass(random: () => number): CanvasTexture {
  const texture = picture(512, (context) => {
    context.fillStyle = '#ececec';
    context.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2600; i++) {
      const [x, y, radius] = [random() * 512, random() * 512, 2 + random() ** 3 * 15];
      const [color, alpha] = random() < 0.5 ? ['255, 255, 235', 0.28] : ['110, 125, 95', 0.13];
      for (const dx of [-512, 0, 512]) {
        for (const dy of [-512, 0, 512]) softSpot(context, [x + dx, y + dy, radius], color, alpha);
      }
    }
  });
  return repeated(texture, TUFTS);
}

function repeated(texture: CanvasTexture, meters: number): CanvasTexture {
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 16;
  texture.repeat.set(1 / meters, 1 / meters);
  return texture;
}

/** The square of land as a map, one meter for every point. */
function fromAbove({ fields, roads, woods, trees, houses, bales }: Country, random: () => number): CanvasTexture {
  const size = 2048;
  const texture = picture(size, (context) => {
    context.fillStyle = '#879e5d';
    context.fillRect(0, 0, size, size);
    context.setTransform(size / PERIOD, 0, 0, -size / PERIOD, size / 2, size / 2); // draws in meters, x to the right
    context.lineCap = context.lineJoin = 'round';

    /** What reaches over an edge has to come in at the other one. */
    const draw = ([x, y]: Point, reach: number, shape: () => void) => {
      for (const dx of [-PERIOD, 0, PERIOD]) {
        for (const dy of [-PERIOD, 0, PERIOD]) {
          if (Math.max(Math.abs(x + dx), Math.abs(y + dy)) > PERIOD / 2 + reach) continue;
          context.save();
          context.translate(dx, dy);
          shape();
          context.restore();
        }
      }
    };
    const outline = (points: readonly Point[]) => {
      context.beginPath();
      for (const [x, y] of points) context.lineTo(x, y);
    };
    const line = (points: readonly Point[], color: string, width: number) => {
      outline(points);
      context.strokeStyle = color;
      context.lineWidth = width;
      context.stroke();
    };

    // Dry and lush patches of grass.
    for (let i = 0; i < 700; i++) {
      const spot: Point = [(random() - 0.5) * PERIOD, (random() - 0.5) * PERIOD];
      const radius = 15 + 85 * random() ** 2;
      const color = random() < 0.5 ? '163, 174, 111' : '112, 143, 79';
      draw(spot, radius, () => softSpot(context, [...spot, radius], color, 0.4));
    }

    for (const { corners, crop } of fields) {
      const [a, b, c, d] = corners;
      const rows = Math.round(distance(between(a, b, 0.5), between(d, c, 0.5)) / 10);
      draw(a, 2 * CELL, () => {
        context.globalAlpha = 0.85; // the patches stay visible
        context.fillStyle = crops[crop];
        outline(corners);
        context.fill();
        for (let k = 1; k < rows; k++) {
          line([between(a, d, k / rows), between(b, c, k / rows)], 'rgba(70, 60, 25, 0.16)', 2.5);
        }
        line([...corners, a], '#7b9654', 5);
      });
    }
    for (const center of woods) {
      draw(center, 75, () => softSpot(context, [...center, 75], '110, 136, 75', 1, 0.95));
    }
    for (const [color, width] of [['#93a068', ROAD_WIDTH + 4], ['#cdc0a0', ROAD_WIDTH]] as const) {
      for (const road of roads) draw(road[0], 2 * CELL, () => line(road, color, width));
    }

    // Shadows, and trampled ground around the houses.
    for (const { north, east } of houses) {
      const [x, y] = place(north, east);
      draw([x, y], 30, () => softSpot(context, [x, y, 30], '196, 182, 148', 0.9, 0.8));
    }
    const shadow = 'rgba(34, 46, 24, 0.5)';
    for (const plan of houses) {
      const points = shadowOf(merged(Object.values(house(plan))));
      draw(points[0], 60, () => {
        context.fillStyle = shadow;
        outline(points);
        context.fill();
      });
    }
    for (const tree of trees) {
      const [x, y] = place(tree.north, tree.east);
      const [radius, away] = [1.2 * spreadOf(tree), 0.3 * tree.height];
      const middle: Vec3 = [x - (SUN[0] / SUN[2]) * away, y - (SUN[1] / SUN[2]) * away, 1.3 * radius];
      draw([x, y], 30, () => softSpot(context, middle, '34, 46, 24', 0.55, 0.8));
    }
    for (const [x, y] of bales) draw([x, y], 5, () => softSpot(context, [x - 0.4, y + 0.3, 2], '34, 46, 24', 0.6));
  });
  texture.offset.set(0.5, 0.5); // the origin is in the middle
  return repeated(texture, PERIOD);
}

/** Trees, houses and bales. The nine squares around the eye reach far into the haze. */
function standing({ trees, houses, bales }: Country, random: () => number): InstancedMesh {
  const [leafy, conifer] = [treeShape(false, true), treeShape(true, true)];
  const shapes = trees.map((tree) => {
    const shape = (tree.isConifer ? conifer : leafy).clone().applyMatrix4(placeOfTree(tree, 2 * Math.PI * random()));
    const shade = 0.85 + 0.3 * random();
    const color = shape.getAttribute('color').array;
    for (let i = 0; i < color.length; i++) color[i] *= shade;
    return shape;
  });
  for (const plan of houses) shapes.push(...Object.values(house(plan)));
  for (const [x, y] of bales) {
    const bale = new CylinderGeometry(0.75, 0.75, 1.3, 7);
    bale.rotateZ(Math.PI * random());
    bale.translate(x, y, 0.72);
    shapes.push(painted(bale, 0xd9c27c));
  }
  const mesh = new InstancedMesh(merged(shapes), new MeshLambertMaterial({ vertexColors: true }), 9);
  for (let i = 0; i < 9; i++) {
    mesh.setMatrixAt(i, new Matrix4().makeTranslation(((i % 3) - 1) * PERIOD, (Math.floor(i / 3) - 1) * PERIOD, 0));
  }
  return mesh;
}
