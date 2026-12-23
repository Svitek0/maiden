import {
  type BufferAttribute,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Uint8BufferAttribute,
  Vector3,
  WebGLRenderer,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ControlSurface } from '../core/airplane.ts';
import type { Design } from '../core/design.ts';
import { toAirplane } from '../core/designModel.ts';
import type { Controls, FlightModel, FlightState } from '../core/flight.ts';
import type { Mesh as StripMesh } from '../core/mesh.ts';
import { rotate } from '../core/quaternion.ts';
import type { Vec3 } from '../core/vec3.ts';
import { fuselageShape, surfaceShapes } from './airplaneGeometry.ts';
import { partShapes } from './airplaneParts.ts';
import { ChaseCamera, drawingPose, type Look, PilotCamera, type Slice, slicesOf, toView } from './flightPose.ts';
import { Scenery, softSpot } from './scenery.ts';

export type CameraName = 'pilot' | 'chase';

export interface FlightFrame {
  state: FlightState;
  /** 0 to 1 for every strip of model.strips.mesh. */
  stall: Float64Array;
  /** 0 to 1 */
  throttle: number;
  /** At the wind sock, earth axes [m/s]. */
  wind: Vec3;
  camera: CameraName;
  /** Since the last frame [s], 0 while paused. */
  dt: number;
}

// White above and dark with stripes below, so a small airplane still shows which side is up.
const paints = {
  above: new Color(0xfbfcfa),
  below: new Color(0x1f4e87),
  stripe: new Color(0xfbfcfa),
  fin: new Color(0xffd23a),
  stall: new Color(0xf01414),
  ink: new Color(0x22313a),
};
/** Stripes across the lower side, one in this many strips of the solver. */
const STRIPE_EVERY = 4;

/** The airplane in flight over an airfield. The caller decides when to draw. */
export class FlightView {
  readonly #host: HTMLElement;
  readonly #renderer = new WebGLRenderer({ antialias: true });
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(45, 1, 0.25, 4000);
  readonly #scenery = new Scenery();
  readonly #shadow = shadowMesh();
  readonly #observer = new ResizeObserver(() => this.#resize());
  #airplane: FlyingAirplane | null = null;
  #cameras: { pilot: PilotCamera; chase: ChaseCamera } | null = null;
  /** Part of the usual view of the pilot. A small picture gets less, or the airplane would be tiny. */
  #share = 1;

  constructor(host: HTMLElement) {
    this.#host = host;
    const canvas = this.#renderer.domElement;
    canvas.setAttribute('aria-label', '3D view of the flight. Stalled parts of the airplane turn red.');
    canvas.style.display = 'block';
    host.append(canvas);
    this.#camera.up.set(0, 0, 1);
    this.#scene.fog = this.#scenery.fog;
    this.#scene.add(this.#scenery.objects, this.#shadow);
    this.#observer.observe(host);
    this.#resize();
  }

  /** Builds the airplane for a new flight and puts the pilot behind the throw. */
  start(model: FlightModel, heading: number): void {
    if (this.#airplane) {
      this.#scene.remove(this.#airplane.objects);
      release(this.#airplane.objects);
    }
    this.#airplane = new FlyingAirplane(model);
    this.#scene.add(this.#airplane.objects);
    const { span } = model.design.wing;
    this.#cameras = {
      pilot: new PilotCamera(heading, span),
      chase: new ChaseCamera(heading, Math.max(span, model.design.fuselage.length)),
    };
  }

  draw({ state, stall, throttle, wind, camera, dt }: FlightFrame): void {
    if (!this.#airplane || !this.#cameras) return;
    // Both cameras follow all the time, so switching between them is instant.
    const looks = {
      pilot: this.#cameras.pilot.follow(state.position, dt, this.#share),
      chase: this.#cameras.chase.follow(state.position, rotate(state.attitude, state.velocity), dt),
    };
    this.#aim(looks[camera]);
    this.#airplane.move(state);
    this.#airplane.showStall(stall);
    this.#airplane.spin(throttle, dt);
    this.#airplane.showLines(this.#pixelsPerMeter(state.position));
    this.#airplane.castShadow(this.#shadow, state);
    this.#scenery.update(this.#camera.position, wind, dt);
    this.#render();
  }

  /** Frees the memory of the graphics card. */
  dispose(): void {
    this.#observer.disconnect();
    release(this.#scene);
    this.#renderer.dispose();
    this.#renderer.forceContextLoss(); // a browser allows only a few pictures like this at a time
    this.#renderer.domElement.remove();
  }

  #aim({ eye, target, fov }: Look): void {
    const { aspect } = this.#camera;
    // Three.js wants the angle from the bottom to the top, here it belongs to the shorter side.
    this.#camera.fov = (2 * Math.atan(Math.tan(fov / 2) / Math.min(1, aspect)) * 180) / Math.PI;
    this.#camera.updateProjectionMatrix();
    this.#camera.position.set(...eye);
    this.#camera.lookAt(...target);
  }

  #pixelsPerMeter(position: Vec3): number {
    const distance = this.#camera.position.distanceTo(new Vector3(...toView(position)));
    return this.#host.clientHeight / (2 * Math.tan((this.#camera.fov * Math.PI) / 360) * distance);
  }

  #resize(): void {
    const { clientWidth, clientHeight } = this.#host;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.#renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.#renderer.setSize(clientWidth, clientHeight);
    this.#camera.aspect = clientWidth / clientHeight;
    this.#share = Math.max(0.6, Math.min(1, Math.min(clientWidth, clientHeight) / 640));
    this.#camera.updateProjectionMatrix();
    this.#render(); // a new size clears the picture and the next frame may be far away
  }

  #render(): void {
    if (this.#cameras && this.#host.clientWidth > 0) this.#renderer.render(this.#scene, this.#camera);
  }
}

/** Frees shapes, materials and pictures of an object and of everything in it. */
function release(root: Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof Mesh || object instanceof LineSegments)) return;
    object.geometry.dispose();
    if (object instanceof InstancedMesh) object.dispose();
    for (const material of [object.material].flat() as (Material & { map?: CanvasTexture | null })[]) {
      material.map?.dispose();
      material.dispose();
    }
  });
}

/**
 * Points behind a hinge go along circles: middle + cos(angle) * ahead + sin(angle) * aside. Drawings
 * with the control at 0, 90 and -90 degrees give all three, and any other angle is then cheap.
 * It holds for the normals too. Points that do not move have only the middle.
 */
class TurningPoints {
  readonly attribute: BufferAttribute;
  readonly #middle: Float32Array;
  readonly #ahead: Float32Array;
  readonly #aside: Float32Array;

  constructor([flat, down, up]: number[][]) {
    this.attribute = new Float32BufferAttribute(flat, 3).setUsage(DynamicDrawUsage);
    this.#middle = Float32Array.from(down, (value, i) => (value + up[i]) / 2);
    this.#ahead = Float32Array.from(flat, (value, i) => value - this.#middle[i]);
    this.#aside = Float32Array.from(down, (value, i) => (value - up[i]) / 2);
  }

  turn(angle: number, [start, end]: Range): void {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const { array } = this.attribute;
    for (let i = start; i < end; i++) array[i] = this.#middle[i] + cos * this.#ahead[i] + sin * this.#aside[i];
    this.attribute.needsUpdate = true;
  }
}

type Range = [start: number, end: number];

/** Half of a surface that has controls. */
interface Flap {
  /** The directions are against the first one, which the angle belongs to. */
  controls: { name: keyof Controls; direction: number }[];
  angle: number;
  skin: Range;
  lines: Range;
}

class FlyingAirplane {
  readonly objects = new Group();
  readonly #model: FlightModel;
  readonly #flaps: Flap[] = [];
  readonly #points: Record<'position' | 'normal' | 'lines', TurningPoints>;
  readonly #stripOf: number[] = [];
  readonly #patches = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    side: DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    fog: false,
  });
  readonly #red: Uint8BufferAttribute;
  readonly #lines = new LineBasicMaterial({ color: paints.ink, transparent: true });
  readonly #propellers: Mesh[] = [];
  readonly #disc = new MeshBasicMaterial({
    color: paints.ink,
    transparent: true,
    side: DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
  });
  readonly #blades = new MeshBasicMaterial({ color: paints.ink, transparent: true });

  constructor(model: FlightModel) {
    this.#model = model;
    const { points, colors, index } = this.#cutSurfaces();
    this.#points = {
      position: new TurningPoints(points.position),
      normal: new TurningPoints(points.normal),
      lines: new TurningPoints(points.lines),
    };
    const { position, normal, lines } = this.#points;
    const skin = new BufferGeometry()
      .setAttribute('position', position.attribute)
      .setAttribute('normal', normal.attribute)
      .setAttribute('color', new Float32BufferAttribute(colors, 3))
      .setIndex(index);

    // The red of the stall lies over the skin. It has no shading, so it is as clear below as above.
    const { r, g, b } = paints.stall;
    const red = this.#stripOf.flatMap(() => [255 * r, 255 * g, 255 * b, 0]);
    this.#red = new Uint8BufferAttribute(red, 4, true).setUsage(DynamicDrawUsage);
    const patches = new BufferGeometry()
      .setAttribute('position', position.attribute)
      .setAttribute('color', this.#red)
      .setIndex(skin.getIndex());

    const paint = { vertexColors: true, roughness: 0.75, side: DoubleSide };
    this.objects.add(
      new Mesh(skin, new MeshStandardMaterial(paint)),
      new Mesh(patches, this.#patches),
      new LineSegments(new BufferGeometry().setAttribute('position', lines.attribute), this.#lines),
      new Mesh(this.#buildBody(model.design), new MeshStandardMaterial(paint)),
    );
    for (const object of this.objects.children) object.frustumCulled = false; // always in the picture
  }

  /** Points of the wing, tail and fin in three drawings, cut into the strips of the solver. */
  #cutSurfaces() {
    const { design, strips } = this.#model;
    const { surfaces } = toAirplane(design);
    // In the same order as the shapes, so the right half is first.
    const halves = surfaces.flatMap(({ mirrored, controls = [] }, surface) =>
      (mirrored ? ([1, -1] as const) : ([0] as const)).map((side) => ({ surface, side, controls })),
    );
    // Only the first control of every surface. On a flying wing the other one moves the same part.
    const names = surfaces.flatMap(({ controls = [] }) => controls.slice(0, 1).map(({ name }) => name));
    const drawings = [0, Math.PI / 2, -Math.PI / 2].map((angle) =>
      surfaceShapes(design, Object.fromEntries(names.map((name) => [name, angle]))),
    );

    const points = { position: [[], [], []], normal: [[], [], []], lines: [[], [], []] } as Record<string, number[][]>;
    const colors: number[] = [];
    const index: number[] = [];
    halves.forEach(({ surface, side, controls }, half) => {
      const { skins } = drawings[0][half];
      const cuts = skins.map((skin) => slicesOfSkin(skin, strips.mesh, surface, side));
      const isFin = design.fin !== null && surface === surfaces.length - 1;
      skins.forEach((skin, k) => this.#paint(skin, cuts[k], isFin, colors, index));

      const ends = () => [points.position[0].length, points.lines[0].length];
      const start = ends();
      drawings.forEach((shapes, i) => {
        shapes[half].skins.forEach((skin, k) => {
          for (const name of ['position', 'normal']) addCut(points[name][i], skin.getAttribute(name).array, cuts[k]);
        });
        for (const value of shapes[half].lines.getAttribute('position').array) points.lines[i].push(value);
      });
      if (controls.length === 0) return;
      const end = ends();
      const first = directionOf(controls[0], side);
      this.#flaps.push({
        controls: controls.map((control) => ({
          name: control.name as keyof Controls,
          direction: first * directionOf(control, side),
        })),
        angle: 0,
        skin: [start[0], end[0]],
        lines: [start[1], end[1]],
      });
    });
    return { points, colors, index };
  }

  /** Strips, colors and triangles for the points that addCut makes from a skin. */
  #paint(skin: BufferGeometry, slices: readonly Slice[], isFin: boolean, colors: number[], index: number[]): void {
    const count = skin.getAttribute('position').count / 4;
    const first = this.#stripOf.length;
    const { above, below, stripe, fin } = paints;
    const add = (strip: number, i: number) => {
      // The loop goes over the top first and comes back along the bottom.
      const lower = strip % STRIPE_EVERY === 0 ? stripe : below;
      colors.push(...(isFin ? fin : i <= (count - 1) / 2 ? above : lower).toArray());
      this.#stripOf.push(strip);
    };
    slices.forEach(({ strip }, n) => {
      const start = first + 2 * count * n;
      for (let i = 0; i < 2 * count; i++) add(strip, i % count);
      for (let i = 0; i + 1 < count; i++) {
        const [a, b] = [start + i, start + count + i];
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    });
    for (const { strip } of [slices[0], slices[slices.length - 1]]) for (let i = 0; i < count; i++) add(strip, i);
    const caps = first + 2 * count * (slices.length - 1);
    for (const corner of skin.getIndex()!.array) if (corner >= 2 * count) index.push(caps + corner);
  }

  /** Fuselage and parts, which never change. Adds the propeller on the way. */
  #buildBody({ fuselage, parts }: Design): BufferGeometry {
    const hull = fuselageShape(fuselage);
    const height = hull.getAttribute('position');
    const edge = fuselage.z - 0.1 * fuselage.height;
    colorBy(hull, (i) => (height.getZ(i) > edge ? paints.above : paints.below));
    const shapes = [hull];
    for (const part of parts) {
      const [box, propeller] = partShapes(part);
      box.updateMatrix();
      const { color } = box.material as MeshStandardMaterial;
      const shape = box.geometry.applyMatrix4(box.matrix);
      shape.deleteAttribute('uv');
      shapes.push(colorBy(shape, () => color));
      if (!propeller) continue;
      propeller.material = this.#disc;
      const blades = new Mesh(new BoxGeometry(0.006, 0.024, 0.236), this.#blades);
      blades.position.copy(propeller.position);
      this.#propellers.push(blades);
      this.objects.add(propeller, blades);
    }
    return mergeGeometries(shapes);
  }

  move(state: FlightState): void {
    const { position, quaternion } = drawingPose(state, this.#model.body.centerOfGravity);
    this.objects.position.set(...position);
    this.objects.quaternion.set(...quaternion);
    for (const flap of this.#flaps) {
      const angle = flap.controls.reduce((sum, { name, direction }) => sum + direction * state.controls[name], 0);
      if (Math.abs(angle - flap.angle) < 0.002) continue;
      flap.angle = angle;
      this.#points.position.turn(angle, flap.skin);
      this.#points.normal.turn(angle, flap.skin);
      this.#points.lines.turn(angle, flap.lines);
    }
  }

  showStall(stall: Float64Array): void {
    const { array } = this.#red;
    let isChanged = false;
    for (let i = 0; i < this.#stripOf.length; i++) {
      const alpha = Math.round(255 * Math.min(1, stall[this.#stripOf[i]]));
      if (array[4 * i + 3] === alpha) continue;
      array[4 * i + 3] = alpha;
      isChanged = true;
    }
    if (isChanged) this.#red.needsUpdate = true;
  }

  /** A real propeller is too fast to see, so the blades turn slowly and fade into a disc. */
  spin(throttle: number, dt: number): void {
    for (const { rotation } of this.#propellers) rotation.x += (throttle > 0 ? 6 + 30 * throttle : 0) * dt;
    this.#blades.opacity = 1 - 0.7 * throttle;
    this.#disc.opacity = 0.28 * Math.min(1, 2 * throttle);
  }

  /** Lines are always one pixel wide, so they would cover an airplane that is far away. */
  showLines(pixelsPerMeter: number): void {
    const size = pixelsPerMeter * this.#model.design.wing.span;
    this.#lines.opacity = Math.min(1, Math.max(0, (size - 70) / 250));
    this.#lines.visible = this.#lines.opacity > 0;
  }

  /** Soft shadow right below. It grows and fades with height, which is how the height can be seen. */
  castShadow(shadow: Mesh<BufferGeometry, MeshBasicMaterial>, { position, attitude }: FlightState): void {
    const { span } = this.#model.design.wing;
    const { length } = this.#model.design.fuselage;
    const height = Math.max(0, -position[2]);
    const blur = 0.06 + 0.03 * height;
    const nose = new Vector3(...toView(rotate(attitude, [1, 0, 0]))).setZ(0);
    const right = new Vector3(...toView(rotate(attitude, [0, 1, 0]))).setZ(0);
    const grow = (axis: Vector3, size: number) => axis.setLength(size * axis.length() + 2 * blur);
    const [x, y] = toView(position);
    shadow.matrix
      .makeBasis(grow(right, 1.15 * span), grow(nose, 1.15 * length), new Vector3(0, 0, 1))
      .setPosition(x, y, 0.03);
    shadow.matrixWorldNeedsUpdate = true;
    shadow.material.opacity = 0.75 / (1 + height / 25);
  }
}

/** On the right half positive ailerons go up, as in the solver. */
const directionOf = ({ opposite }: ControlSurface, side: -1 | 0 | 1): 1 | -1 => (opposite && side === 1 ? -1 : 1);

// A skin has a loop of points around the airfoil at both ends, and both once more for the caps.

function slicesOfSkin(skin: BufferGeometry, mesh: StripMesh, surface: number, side: -1 | 0 | 1): Slice[] {
  const position = skin.getAttribute('position');
  const count = position.count / 4;
  const pointAt = (i: number): Vec3 => [position.getX(i), position.getY(i), position.getZ(i)];
  const nose = (count - 1) / 2; // the leading edge is halfway around
  return slicesOf(mesh, surface, side, pointAt(nose), pointAt(count + nose));
}

/** Loops at both ends of every slice, then the caps as they are. Skins are straight between their ends. */
function addCut(points: number[], skin: ArrayLike<number>, slices: readonly Slice[]): void {
  const size = skin.length / 4;
  for (const { from, to } of slices) {
    for (const t of [from, to]) for (let i = 0; i < size; i++) points.push(skin[i] + (skin[size + i] - skin[i]) * t);
  }
  for (let i = 2 * size; i < 4 * size; i++) points.push(skin[i]);
}

function colorBy(shape: BufferGeometry, colorOf: (i: number) => Color): BufferGeometry {
  const colors = Array.from({ length: shape.getAttribute('position').count }, (_, i) => colorOf(i).toArray()).flat();
  return shape.setAttribute('color', new Float32BufferAttribute(colors, 3));
}

/** Soft cross of a wing and a fuselage. The wing lies along x and the nose points along y. */
function shadowMesh(): Mesh<BufferGeometry, MeshBasicMaterial> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser cannot draw on a canvas');
  for (const [width, height, middle] of [[62, 24, 54], [20, 62, 64], [30, 14, 104]]) {
    context.save();
    context.translate(64, middle);
    context.scale(width / 64, height / 64);
    softSpot(context, [0, 0, 64], '20, 30, 20', 0.95, 0.85);
    context.restore();
  }
  const material = new MeshBasicMaterial({
    map: new CanvasTexture(canvas),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  const shadow = new Mesh(new PlaneGeometry(1, 1), material);
  shadow.matrixAutoUpdate = false;
  shadow.frustumCulled = false;
  return shadow;
}
