import {
  BufferGeometry,
  type CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  SphereGeometry,
  Vector3,
} from 'three';
import { lerp, type Vec3 } from '../core/vec3.ts';
import { buildings } from './buildings.ts';
import { grass, inMeters, Land } from './country.ts';
import {
  colors,
  merged,
  ON_GROUND,
  onGround,
  painted,
  picture,
  place,
  type Point,
  randomNumbers,
  shadowOf,
  softSpot,
  SUN,
} from './shapes.ts';
import { airfieldTrees, planted, spreadOf, type Tree } from './trees.ts';

export { softSpot };

// The airfield, all built in code. View axes: x south, y east, z up. The pilot stands near the origin.
// Every direction has its own landmark: poplars in the north, a hut and an orchard in the east,
// a dark forest in the south, a farm in the west and a mountain in the northwest. The sky, the clouds
// and the hills go with the eye, as if they were too far away to ever come closer. The land goes on
// without an end (country.ts), so there is no edge to fly to.

const HAZE = 0xe3ebea;
/** Everything is lost in the haze from here on [m]. */
const SIGHT = 2600;
/** Height of the eye where the hills begin to rise with it [m]. */
const HILLS_RISE_FROM = 150;
const RUNWAY = { south: -45, north: 125, width: 11 };
/** Wind that holds the sock halfway up [m/s]. */
const SOCK_WIND = 2.6;
const SOCK_LAG = 0.5;

export class Scenery {
  readonly objects = new Group();
  readonly fog = new Fog(HAZE, 150, SIGHT);
  /** So far away that it moves with the eye. */
  readonly #sky = new Group();
  readonly #hills = hills();
  readonly #land: Land;
  readonly #sock = new Mesh(sockShape(), new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
  #wind: Vec3 | null = null;

  constructor() {
    const random = randomNumbers(7);
    const tufts = grass(random);
    const skylight = new HemisphereLight(0xffffff, 0xa9b58f, 1.9);
    const sun = new DirectionalLight(0xfffaf0, 2.2);
    sun.position.set(...SUN);
    const slant = sun.position.clone().normalize().z;
    const onFlatGround = skylight.color.clone().multiplyScalar(skylight.intensity);
    onFlatGround.add(sun.color.clone().multiplyScalar(sun.intensity * slant));

    this.#land = new Land(random, tufts, onFlatGround);
    this.#sky.add(sky(), clouds(random));
    this.#sock.position.set(...SOCK_TOP);
    const things = buildings();
    const trees = airfieldTrees(random);
    this.objects.add(
      skylight,
      sun,
      this.#sky,
      this.#hills,
      this.#land.objects,
      mown(tufts),
      shadows(things, trees),
      new Mesh(merged([...things, pole(), ...cones()]), new MeshLambertMaterial({ vertexColors: true })),
      ...planted(trees, random),
      this.#sock,
    );
  }

  /** `wind` in earth axes. */
  update(eye: Vector3, wind: Vec3, dt: number): void {
    this.#sky.position.copy(eye);
    // The hills stand on the ground. From high above they would look like a low wall around the land,
    // so there they rise with the eye.
    this.#hills.position.set(eye.x, eye.y, Math.max(0, eye.z - HILLS_RISE_FROM));
    this.#land.follow(eye);

    // The sock is cloth, so it does not follow every gust.
    this.#wind = lerp(this.#wind ?? wind, wind, 1 - Math.exp(-dt / SOCK_LAG));
    const [north, east] = this.#wind;
    // Drag grows with the square of the wind and lifts the sock against its weight.
    const speed = Math.hypot(north, east);
    const along = new Vector3(...place(north, east)).multiplyScalar(speed / SOCK_WIND ** 2);
    along.setZ(-1).normalize();
    this.#sock.quaternion.setFromUnitVectors(new Vector3(1, 0, 0), along);
  }
}

function sky(): Mesh {
  const shape = new SphereGeometry(3000, 48, 40);
  shape.rotateX(Math.PI / 2);
  const [haze, low, high] = [HAZE, 0x9fc6e0, 0x5a92c6].map((color) => new Color(color));
  const height = shape.getAttribute('position');
  shape.setAttribute(
    'color',
    colors(height.count, (i) => {
      const up = Math.max(0, height.getZ(i) / 3000);
      return haze.clone().lerp(low, Math.min(1, up / 0.22)).lerp(high, Math.min(1, up / 0.9) ** 1.2);
    }),
  );
  const material = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, fog: false, depthWrite: false });
  material.dithering = true; // the slow change of color would show steps
  const dome = new Mesh(shape, material);
  dome.renderOrder = -2;
  return dome;
}

/** Heaps with a flat base, in four kinds. */
function clouds(random: () => number): Mesh {
  const kinds = 2; // in each direction of the picture
  const texture = picture(512, (context) => {
    for (let kind = 0; kind < kinds ** 2; kind++) {
      context.save();
      context.translate(256 * (kind % kinds) + 128, 256 * Math.floor(kind / kinds) + 170);
      for (let i = 0; i < 60; i++) {
        const x = (random() - 0.5) * 150;
        const heap = 1 - (x / 100) ** 2;
        const radius = 17 + 21 * heap * random();
        softSpot(context, [x, -radius * 0.4 - 55 * heap ** 2 * random() ** 1.6, radius], '255, 255, 255', 0.42, 0.7);
      }
      context.restore();
    }
    // Only the white part of the cloud gets a gray base.
    context.globalCompositeOperation = 'source-atop';
    for (const base of [185, 441]) {
      const shade = context.createLinearGradient(0, base - 60, 0, base);
      shade.addColorStop(0, 'rgba(150, 170, 190, 0)');
      shade.addColorStop(1, 'rgba(150, 170, 190, 0.55)');
      context.fillStyle = shade;
      context.fillRect(0, base - 60, 512, 80);
    }
  });
  const count = 20;
  const shapes: BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const width = 480 + random() * 700;
    const cloud = new PlaneGeometry(random() < 0.5 ? width : -width, width * 0.8);
    const uv = cloud.getAttribute('uv');
    const [column, line] = [Math.floor(random() * kinds), Math.floor(random() * kinds)];
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (uv.getX(k) + column) / kinds, (uv.getY(k) + line) / kinds);
    cloud.rotateX(Math.PI / 2);
    cloud.translate(0, 2400, 0);
    cloud.rotateX(0.2 + random() ** 1.5 * 1.1);
    cloud.rotateZ(((i + random() * 0.7) / count) * 2 * Math.PI);
    shapes.push(cloud);
  }
  const material = new MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.9,
    side: DoubleSide,
    forceSinglePass: true,
    fog: false,
    depthWrite: false,
  });
  const mesh = new Mesh(merged(shapes), material);
  mesh.renderOrder = -1;
  return mesh;
}

/** Two rings of hills. They rise out of the haze, which is already in their colors. */
function hills(): Mesh {
  const bump = (angle: number, center: number, width: number) => {
    const away = ((angle - center + 540) % 360) - 180;
    return Math.exp(-(away ** 2) / (2 * width ** 2));
  };
  const wave = (angle: number, ...parts: [times: number, shift: number][]) =>
    parts.reduce((sum, [times, shift]) => sum + Math.sin((angle * Math.PI * times) / 180 + shift) / parts.length, 0);
  // Angles as on a compass. The mountain is in the northwest, the east is flat.
  const far = (angle: number) =>
    55 +
    22 * wave(angle, [3, 1], [7, 2], [16, 0]) +
    210 * bump(angle, 318, 9) +
    90 * bump(angle, 338, 9) +
    70 * bump(angle, 200, 25);
  const near = (angle: number) =>
    22 +
    9 * wave(angle, [4, 0], [9, 3], [23, 1]) +
    40 * bump(angle, 255, 22) +
    26 * bump(angle, 20, 14) -
    12 * bump(angle, 95, 25);
  const shapes = [
    { radius: 1600, height: far, foot: 0xdbe5e5, top: 0x9db8c4 },
    { radius: 1150, height: near, foot: 0xdae5df, top: 0x8dab92 },
  ].map(({ radius, height, foot, top }, ring) => {
    const steps = 360;
    const shape = new PlaneGeometry(1, 1, steps, 1);
    const position = shape.getAttribute('position');
    for (let i = 0; i <= steps; i++) {
      const [north, east] = [Math.cos((i * Math.PI) / 180), Math.sin((i * Math.PI) / 180)];
      position.setXYZ(i, ...place(radius * north, radius * east, height(i)));
      position.setXYZ(steps + 1 + i, ...place(radius * north, radius * east));
    }
    // Behind all that is not lost in the haze yet, but still in front of the clouds.
    const grow = (2390 - 10 * ring) / radius;
    shape.scale(grow, grow, grow);
    const [low, high] = [new Color(foot), new Color(top)];
    return shape.setAttribute('color', colors(position.count, (i) => (i <= steps ? high : low)));
  });
  return new Mesh(merged(shapes), new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, fog: false }));
}

/** The runway in stripes there and back, and the way from the road to the hut. */
function mown(tufts: CanvasTexture): Mesh {
  const { south, north, width } = RUNWAY;
  const stripes = 6;
  const shapes: BufferGeometry[] = [];
  for (let i = 0; i < stripes; i++) {
    const stripe = new PlaneGeometry(north - south, width / stripes);
    stripe.translate(...place((north + south) / 2, ((i + 0.5) / stripes - 0.5) * width, 0.015));
    shapes.push(inMeters(painted(stripe, i % 2 ? 0xc3d192 : 0xb0c57f)));
  }
  const parking = new PlaneGeometry(6.4, 7);
  parking.translate(...place(32.6, 62.8, 0.012));
  shapes.push(...[way(), parking].map((shape) => inMeters(painted(shape, 0xcdc0a0))));
  return new Mesh(merged(shapes), onGround({ map: tufts, vertexColors: true }));
}

/** From the parking at the hut around the orchard to the road, which is 340 m east (country.ts). */
function way(): BufferGeometry {
  const points = [[32.5, 66], [33, 80], [44, 97], [66, 113], [82, 130], [84, 160], [80, 340]].map(([north, east]) =>
    new Vector3(...place(north, east, 0.012)),
  );
  const shape = new PlaneGeometry(1, 1, points.length - 1, 1);
  const position = shape.getAttribute('position');
  points.forEach((point, i) => {
    const along = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]);
    const left = new Vector3(-along.y, along.x, 0).setLength(1.4);
    position.setXYZ(i, ...point.clone().add(left).toArray());
    position.setXYZ(points.length + i, ...point.clone().sub(left).toArray());
  });
  return shape;
}

/** Along both edges of the runway. */
function cones(): BufferGeometry[] {
  const { south, north, width } = RUNWAY;
  const shapes: BufferGeometry[] = [];
  for (let along = south; along <= north; along += 17) {
    for (const side of [-1, 1]) {
      const cone = new ConeGeometry(0.16, 0.45, 8);
      cone.rotateX(Math.PI / 2);
      cone.translate(...place(along, side * (width / 2 + 0.3), 0.225));
      shapes.push(painted(cone, 0xf08a24));
    }
  }
  return shapes;
}

/** Sharp ones of things and soft ones of trees. They hold everything on the ground. */
function shadows(things: readonly BufferGeometry[], trees: readonly Tree[]): Mesh {
  const [corners, uv]: [number[], number[]] = [[], []];
  const fan = (points: readonly Point[], uvOf: (i: number) => Point) => {
    for (let i = 1; i + 1 < points.length; i++) {
      for (const k of [0, i, i + 1]) {
        corners.push(...points[k], 0.02);
        uv.push(...uvOf(k));
      }
    }
  };
  for (const thing of things) fan(shadowOf(thing), () => [0.5, 0.5]); // the middle of the soft spot is all dark
  // Away from the sun and across.
  const slope = Math.hypot(SUN[0], SUN[1]);
  const [ax, ay] = [-SUN[0] / slope, -SUN[1] / slope];
  for (const tree of trees) {
    const [x, y] = place(tree.north, tree.east);
    const long = 0.3 * tree.height * (slope / SUN[2]) + 0.8 * spreadOf(tree);
    const wide = 1.15 * spreadOf(tree);
    const quad = [[0, -1], [2, -1], [2, 1], [0, 1]].map(([along, across]): Point => {
      const [a, b] = [(along - 0.15) * long, across * wide];
      return [x + a * ax - b * ay, y + a * ay + b * ax];
    });
    fan(quad, (i) => ([[0, 0], [1, 0], [1, 1], [0, 1]] as const)[i]);
  }
  const shape = new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(corners, 3))
    .setAttribute('uv', new Float32BufferAttribute(uv, 2));
  const spot = picture(64, (context) => softSpot(context, [32, 32, 32], '255, 255, 255', 1, 0.85));
  const material = new MeshBasicMaterial({
    map: spot,
    color: 0x222e18,
    opacity: 0.5,
    transparent: true,
    depthWrite: false,
    ...ON_GROUND,
  });
  const mesh = new Mesh(shape, material);
  mesh.renderOrder = -1; // below everything of the airplane that is transparent
  return mesh;
}

const SOCK_TOP = place(32, -8, 3.6);
const SOCK_LENGTH = 1.9;

function pole(): BufferGeometry {
  const shape = new CylinderGeometry(0.04, 0.05, 3.7, 8);
  shape.rotateX(Math.PI / 2);
  shape.translate(SOCK_TOP[0], SOCK_TOP[1], 1.85);
  return painted(shape, 0xf4f5f2);
}

/** Hangs from the pole at the origin and points along x. */
function sockShape(): BufferGeometry {
  const rings = 5;
  const radius = (i: number) => 0.27 - (0.15 * i) / rings;
  return merged(
    Array.from({ length: rings }, (_, i) => {
      const length = SOCK_LENGTH / rings;
      const ring = new CylinderGeometry(radius(i + 1), radius(i), length, 14, 1, true);
      ring.rotateZ(-Math.PI / 2); // from its own y axis to x
      ring.translate((i + 0.5) * length, 0, 0);
      return painted(ring, i % 2 ? 0xfbfcfa : 0xf0701a);
    }),
  );
}

