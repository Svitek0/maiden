import {
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { ThrowResult } from '../core/throws.ts';
import type { Vec3 } from '../core/vec3.ts';
import { toView } from './flightPose.ts';
import { Scenery } from './scenery.ts';

// Light and dark, so they differ on the grass for everyone. The key in the panel has the same colors.
const COLORS = { up: 0xffffff, down: 0x8f1108 };
/** Radius of the ball at the end of a path [m]. */
const END = 0.35;
/** Steady air in the wind sock, the throws have it from the front [m/s]. */
const WIND: Vec3 = [-3, 0, 0];

/** Paths of many throws over the airfield. Draws only when something changes. */
export class ThrowsView {
  readonly #host: HTMLElement;
  readonly #renderer = new WebGLRenderer({ antialias: true });
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(45, 1, 0.5, 4000);
  readonly #controls: OrbitControls;
  readonly #scenery = new Scenery();
  readonly #clouds = [new Cloud(COLORS.up, 1.4, 0.75), new Cloud(COLORS.down, 1.8, 0.85)];
  #isDrawPlanned = false;

  constructor(host: HTMLElement) {
    this.#host = host;
    const canvas = this.#renderer.domElement;
    canvas.setAttribute('aria-label', '3D view of the paths of all throws. The numbers are in the panel.');
    canvas.style.display = 'block';
    host.append(canvas);
    this.#scene.fog = this.#scenery.fog;
    this.#scene.add(this.#scenery.objects, ...this.#clouds.flatMap(({ lines, ends }) => [lines, ends]));
    this.#camera.up.set(0, 0, 1);
    this.#camera.position.set(...toView([-26, 20, -16]));
    this.#controls = new OrbitControls(this.#camera, canvas);
    this.#controls.target.set(...toView([26, 0, -3]));
    this.#controls.minDistance = 5;
    this.#controls.maxDistance = 300;
    this.#controls.maxPolarAngle = 0.49 * Math.PI; // the eye stays above the ground
    this.#controls.addEventListener('change', () => this.#requestDraw());
    this.#controls.update();
    new ResizeObserver(() => this.#resize()).observe(host);
    this.#resize();
  }

  show(up: readonly ThrowResult[], down: readonly ThrowResult[]): void {
    const [white, red] = this.#clouds;
    white.show(up);
    red.show(down);
    // Three.js would sort them by the distance of their middles, so they would swap when the camera
    // turns. The smaller cloud is on top, or it would hardly be seen.
    white.lines.renderOrder = up.length < down.length ? 2 : 1;
    red.lines.renderOrder = 3 - white.lines.renderOrder;
    this.#requestDraw();
  }

  #requestDraw(): void {
    if (this.#isDrawPlanned) return;
    this.#isDrawPlanned = true;
    requestAnimationFrame(() => {
      this.#isDrawPlanned = false;
      if (this.#host.clientWidth === 0) return;
      this.#scenery.update(this.#camera.position, WIND, 1);
      this.#renderer.render(this.#scene, this.#camera);
    });
  }

  #resize(): void {
    const { clientWidth, clientHeight } = this.#host;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.#renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.#renderer.setSize(clientWidth, clientHeight);
    this.#camera.aspect = clientWidth / clientHeight;
    this.#camera.updateProjectionMatrix();
    this.#requestDraw();
  }
}

/** Paths of one color with a ball at the end of each. */
class Cloud {
  readonly lines: LineSegments2;
  readonly ends: InstancedMesh;

  constructor(color: number, linewidth: number, opacity: number) {
    this.lines = new LineSegments2(
      new LineSegmentsGeometry(),
      new LineMaterial({ color, linewidth, opacity, transparent: true, depthWrite: false }),
    );
    this.lines.frustumCulled = false; // its size changes with every result
    this.ends = new InstancedMesh(new SphereGeometry(END, 12, 8), new MeshBasicMaterial({ color: new Color(color) }), 0);
    this.ends.frustumCulled = false;
  }

  show(throws: readonly ThrowResult[]): void {
    this.lines.visible = throws.length > 0;
    if (throws.length === 0) {
      this.ends.count = 0;
      return;
    }
    this.lines.geometry.dispose();
    this.lines.geometry = new LineSegmentsGeometry().setPositions(segments(throws.map(({ path }) => path)));
    if (this.ends.instanceMatrix.count < throws.length) {
      this.ends.dispose();
      this.ends.instanceMatrix = new InstancedBufferAttribute(new Float32Array(2 * 16 * throws.length), 16);
    }
    this.ends.count = throws.length;
    throws.forEach(({ path }, i) => {
      const [north, east, down] = path.subarray(path.length - 3);
      this.ends.setMatrixAt(i, new Matrix4().setPosition(new Vector3(...toView([north, east, down]))));
    });
    this.ends.instanceMatrix.needsUpdate = true;
  }
}

/** Both ends of every piece of all paths, in the axes of the view. */
export function segments(paths: readonly Float32Array[]): Float32Array {
  const pieces = paths.reduce((sum, path) => sum + path.length / 3 - 1, 0);
  const result = new Float32Array(6 * pieces);
  let at = 0;
  for (const path of paths) {
    for (let i = 3; i < path.length; i += 3) {
      result.set(toView([path[i - 3], path[i - 2], path[i - 1]]), at);
      result.set(toView([path[i], path[i + 1], path[i + 2]]), at + 3);
      at += 6;
    }
  }
  return result;
}
