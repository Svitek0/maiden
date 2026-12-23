import {
  Box3,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  GridHelper,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { Design } from '../core/design.ts';
import type { Streamline } from '../core/streamlines.ts';
import { add, sub, type Vec3 } from '../core/vec3.ts';
import type { Deflections } from '../core/vlm.ts';
import { onThemeChange, styleOf } from '../theme.ts';
import { fuselageShape, surfaceShapes } from './airplaneGeometry.ts';
import { partShapes } from './airplaneParts.ts';
import { cornersOf, framing } from './framing.ts';
import { framePose, type Playback } from './playback.ts';
import { closestAlongX, type Handle, handles, onHorizontalPlane } from './handles.ts';

export type ViewName = '3d' | 'top' | 'side';

/** Direction from the airplane to the camera. The handles are on the right wing, so look from there. */
const VIEWS: Record<ViewName, Vec3> = { '3d': [-0.8, 0.75, 0.6], top: [0.001, 0, 1], side: [0, 1, 0.02] };

/** On a phone a finger that turns the airplane would catch a handle and change the design. */
export const HAS_HANDLES = !matchMedia('(pointer: coarse) and (max-width: 900px), (pointer: coarse) and (max-height: 500px)').matches;
/** Pixels around a handle in which the pointer still catches it. */
const REACH = 16;

const materials = {
  // Pushed back a little in depth, otherwise the skin covers parts of its own outline.
  skin: new MeshStandardMaterial({
    roughness: 0.75,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  }),
  // See-through, so that the battery inside stays visible.
  fuselage: new MeshStandardMaterial({
    roughness: 0.8,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
  }),
  lines: new LineBasicMaterial(),
  steady: new LineBasicMaterial(),
  // Marked as transparent only to be drawn after the fuselage, which is see-through too.
  handle: new MeshBasicMaterial({ depthTest: false, transparent: true }),
  // WebGL draws plain lines one pixel wide. These are thin strips turned to the camera.
  above: new LineMaterial({ linewidth: 1.6 }),
  below: new LineMaterial({ linewidth: 1.6 }),
  activeHandle: new MeshBasicMaterial({ depthTest: false, transparent: true }),
  battery: new MeshStandardMaterial({ roughness: 0.7 }),
  part: new MeshStandardMaterial({ roughness: 0.7 }),
  propeller: new MeshBasicMaterial({ transparent: true, opacity: 0.18, side: DoubleSide }),
} satisfies Record<string, Material>;

/** Variables in style.css with the colors of the materials. */
const COLORS: Record<keyof typeof materials, string> = {
  skin: 'skin',
  fuselage: 'shell',
  lines: 'ink',
  steady: 'steady',
  handle: 'handle',
  above: 'above',
  below: 'below',
  activeHandle: 'ink',
  battery: 'battery',
  part: 'part',
  propeller: 'ink',
};

export interface ViewEvents {
  /** Called many times during a drag. */
  preview(design: Design): void;
  /** Called once when the drag ends. */
  commit(): void;
}

interface Drag {
  handle: Handle;
  /** Where the handle was and where the pointer took hold of it, so it does not jump. */
  from: Vec3;
  grabbed: Vec3;
}

/** The airplane in 3D with handles that change its design. Draws only when something changed. */
export class AirplaneView {
  readonly #host: HTMLElement;
  readonly #events: ViewEvents;
  readonly #renderer = new WebGLRenderer({ antialias: true });
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(30, 1, 0.01, 100);
  readonly #controls: OrbitControls;
  readonly #airplane = new Group();
  readonly #air = new Group();
  /** Handles, marks and air. They belong to the airplane at rest, so they hide while it moves. */
  readonly #resting = new Group();
  /** Outline of the undisturbed airplane, to see how far the moving one went. */
  readonly #steady = new Group();
  readonly #dots = new Map<string, Mesh>();
  readonly #markers = [marker('CG', 'right', drawCenterOfGravity), marker('NP', 'left', drawNeutralPoint)];
  readonly #centerOfGravity = this.#markers[0].sprite;
  readonly #neutralPoint = this.#markers[1].sprite;
  readonly #grid = new GridHelper(4, 40, 0xffffff, 0xffffff); // its material gives it the color
  readonly #tip = document.createElement('div');
  readonly #raycaster = new Raycaster();
  #design: Design;
  #deflections: Deflections = {};
  #drag: Drag | null = null;
  #hovered: Handle | null = null;
  #isDrawPlanned = false;
  #playback: Playback | null = null;
  #playedSince = 0;

  constructor(host: HTMLElement, design: Design, events: ViewEvents) {
    this.#host = host;
    this.#events = events;
    this.#design = design;
    const canvas = this.#renderer.domElement;
    canvas.setAttribute('aria-label', '3D view of the airplane. Every dimension can also be typed in the panel.');
    this.#tip.className = 'handle-tip';
    this.#tip.hidden = true;
    host.append(canvas, this.#tip);

    this.#camera.up.set(0, 0, 1); // Three.js expects y up, our geometry has z up
    const sun = new DirectionalLight(0xffffff, 1.8);
    sun.position.set(-1, -1.5, 3);
    this.#grid.rotation.x = Math.PI / 2; // it lies in the plane of x and z by default
    this.#scene.add(new HemisphereLight(0xffffff, 0xb9c4c4, 2), sun, this.#grid, this.#airplane, this.#steady, this.#resting);
    this.#resting.add(this.#air, this.#centerOfGravity, this.#neutralPoint);
    this.#steady.visible = false;
    for (const { id } of handles) {
      const dot = new Mesh(new SphereGeometry(1, 20, 14), materials.handle);
      dot.renderOrder = 2;
      this.#dots.set(id, dot);
      this.#resting.add(dot);
    }

    // Registered before the camera controls, so a handle can take the pointer first.
    canvas.addEventListener('pointerdown', this.#onPointerDown);
    canvas.addEventListener('pointermove', this.#onPointerMove);
    canvas.addEventListener('pointerup', this.#onPointerUp);
    canvas.addEventListener('pointercancel', this.#onPointerUp);
    canvas.addEventListener('pointerleave', () => this.#hover(null));
    this.#controls = new OrbitControls(this.#camera, canvas);
    this.#controls.minDistance = 0.2;
    this.#controls.maxDistance = 20;
    this.#controls.addEventListener('change', () => this.#requestDraw());
    new ResizeObserver(() => this.#resize()).observe(host);

    this.#resize();
    this.show(design);
    this.look('3d');
    this.#recolor();
    onThemeChange(() => this.#recolor());
  }

  #recolor(): void {
    for (const name of Object.keys(COLORS) as (keyof typeof COLORS)[]) materials[name].color.set(styleOf(COLORS[name]));
    this.#grid.material.color.set(styleOf('grid'));
    this.#scene.background = new Color(styleOf('paper'));
    for (const { draw } of this.#markers) draw();
    this.#requestDraw();
  }

  show(design: Design): void {
    this.#design = design;
    this.#build();
    this.#grid.position.z = design.fuselage.z - design.fuselage.height;
    for (const { id, position } of handles) {
      const place = position(design);
      const dot = this.#dots.get(id)!;
      dot.visible = HAS_HANDLES && place !== null;
      if (place) dot.position.set(...place);
    }
    this.#requestDraw();
  }

  /** Turns the controls of the drawing, in the same directions as in the solver. */
  deflect(deflections: Deflections): void {
    const names = new Set([...Object.keys(deflections), ...Object.keys(this.#deflections)]);
    if ([...names].every((name) => (deflections[name] ?? 0) === (this.#deflections[name] ?? 0))) return;
    this.#deflections = deflections;
    this.#build();
    this.#requestDraw();
  }

  #build(): void {
    const design = this.#design;
    for (const child of this.#airplane.children) {
      if (child instanceof Mesh || child instanceof LineSegments) child.geometry.dispose();
    }
    this.#airplane.clear();
    this.#steady.clear(); // shares its lines with the airplane
    for (const { skins, lines } of surfaceShapes(design, this.#deflections)) {
      for (const skin of skins) this.#airplane.add(new Mesh(skin, materials.skin));
      this.#airplane.add(new LineSegments(lines, materials.lines));
      this.#steady.add(new LineSegments(lines, materials.steady));
    }
    for (const part of design.parts) this.#airplane.add(...partShapes(part, materials));
    const fuselage = new Mesh(fuselageShape(design.fuselage), materials.fuselage);
    fuselage.renderOrder = 1;
    this.#airplane.add(fuselage);
  }

  showStreamlines(lines: readonly Streamline[]): void {
    for (const child of this.#air.children) if (child instanceof LineSegments2) child.geometry.dispose();
    this.#air.clear();
    for (const side of ['above', 'below'] as const) {
      const positions: number[] = [];
      for (const line of lines) {
        if (line.side !== side) continue;
        for (let i = 1; i < line.points.length; i++) {
          positions.push(...line.points[i - 1], ...line.points[i]);
        }
      }
      if (positions.length === 0) continue;
      this.#air.add(new LineSegments2(new LineSegmentsGeometry().setPositions(positions), materials[side]));
    }
    this.#requestDraw();
  }

  /** The neutral point is drawn at the height of the CG, so the gap between them is the static margin. */
  showBalance(balance: { centerOfGravity: Vec3; neutralPoint: number } | null): void {
    this.#centerOfGravity.visible = this.#neutralPoint.visible = balance !== null;
    if (balance) {
      const [x, y, z] = balance.centerOfGravity;
      this.#centerOfGravity.position.set(x, y, z);
      this.#neutralPoint.position.set(balance.neutralPoint, 0, z);
    }
    this.#requestDraw();
  }

  /** Repeats a motion of the airplane until it gets null. Editing by handles waits meanwhile. */
  play(playback: Playback | null): void {
    const isNew = playback?.mode.name !== this.#playback?.mode.name;
    this.#playback = playback;
    // The same motion of a changed airplane goes on where it was.
    if (isNew) this.#playedSince = performance.now();
    this.#steady.visible = playback !== null;
    this.#resting.visible = playback === null;
    if (!playback) {
      this.#airplane.position.set(0, 0, 0);
      this.#airplane.quaternion.identity();
    }
    this.#hover(null);
    this.#requestDraw();
  }

  #move(playback: Playback): void {
    const { roll, pitch, yaw, forward, up } = framePose(playback, (performance.now() - this.#playedSince) / 1000);
    // Yaw, then pitch, then roll, each about an axis of the airplane. Body axes in the drawing: x aft, z up.
    const about = (x: number, y: number, z: number, angle: number) =>
      new Quaternion().setFromAxisAngle(new Vector3(x, y, z), angle);
    const { quaternion, position } = this.#airplane;
    quaternion.copy(about(0, 0, -1, yaw)).multiply(about(0, 1, 0, pitch)).multiply(about(-1, 0, 0, roll));
    // It turns about the CG, so the CG has to stay where it is.
    const center = this.#centerOfGravity.position;
    position.copy(center).sub(center.clone().applyQuaternion(quaternion));
    position.x -= forward;
    position.z += up;
  }

  /** Turns the camera and moves it just far enough to see the whole airplane. */
  look(name: ViewName): void {
    const { position, target } = framing(cornersOf(new Box3().setFromObject(this.#airplane)), new Vector3(...VIEWS[name]), this.#camera);
    this.#controls.target.copy(target);
    this.#camera.position.copy(position);
    this.#controls.update();
    this.#requestDraw();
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

  #requestDraw(): void {
    if (this.#isDrawPlanned) return;
    this.#isDrawPlanned = true;
    requestAnimationFrame(() => {
      this.#isDrawPlanned = false;
      const playback = this.#playback;
      if (playback) this.#move(playback);
      // Handles and marks keep their size on the screen at any distance.
      const pixel = (object: { position: Vector3 }) =>
        (2 * Math.tan(((this.#camera.fov / 2) * Math.PI) / 180) * this.#camera.position.distanceTo(object.position)) /
        this.#host.clientHeight;
      for (const [id, dot] of this.#dots) {
        const isActive = id === (this.#drag?.handle ?? this.#hovered)?.id;
        dot.material = isActive ? materials.activeHandle : materials.handle;
        dot.scale.setScalar(pixel(dot) * (isActive ? 9 : 6.5));
      }
      for (const mark of [this.#centerOfGravity, this.#neutralPoint]) mark.scale.setScalar(pixel(mark) * 56);
      this.#renderer.render(this.#scene, this.#camera);
      if (playback) this.#requestDraw();
    });
  }

  readonly #onPointerDown = (event: PointerEvent): void => {
    const handle = event.button === 0 ? this.#handleAt(event) : null;
    const from = handle?.position(this.#design);
    if (!handle || !from) return;
    const grabbed = this.#under(event, handle, from);
    if (!grabbed) return;
    this.#drag = { handle, from, grabbed };
    this.#controls.enabled = false;
    this.#renderer.domElement.setPointerCapture(event.pointerId);
    this.#requestDraw();
  };

  readonly #onPointerMove = (event: PointerEvent): void => {
    if (!this.#drag) {
      if (event.buttons === 0) this.#hover(this.#handleAt(event), event);
      return;
    }
    const { handle, from, grabbed } = this.#drag;
    const now = this.#under(event, handle, from);
    if (now) this.#events.preview(handle.move(this.#design, add(from, sub(now, grabbed))));
    this.#showTip(handle, event);
  };

  readonly #onPointerUp = (): void => {
    if (!this.#drag) return;
    this.#drag = null;
    this.#controls.enabled = true;
    this.#events.commit();
    this.#hover(null);
  };

  #hover(handle: Handle | null, event?: PointerEvent): void {
    if (this.#drag) return;
    if (handle && event) this.#showTip(handle, event);
    else this.#tip.hidden = true;
    if (handle === this.#hovered) return;
    this.#hovered = handle;
    this.#renderer.domElement.style.cursor = handle ? 'grab' : '';
    this.#requestDraw();
  }

  #showTip(handle: Handle, event: PointerEvent): void {
    const { left, top } = this.#host.getBoundingClientRect();
    this.#tip.textContent = handle.label(this.#design);
    this.#tip.style.transform = `translate(${event.clientX - left + 14}px, ${event.clientY - top + 14}px)`;
    this.#tip.hidden = false;
  }

  /** The closest handle on the screen, if there is one within reach. */
  #handleAt(event: PointerEvent): Handle | null {
    if (this.#playback || !HAS_HANDLES) return null;
    const { left, top, width, height } = this.#host.getBoundingClientRect();
    let best: Handle | null = null;
    let least = REACH;
    for (const handle of handles) {
      const place = handle.position(this.#design);
      if (!place) continue;
      const { x, y } = new Vector3(...place).project(this.#camera);
      const distance = Math.hypot(
        left + ((x + 1) / 2) * width - event.clientX,
        top + ((1 - y) / 2) * height - event.clientY,
      );
      if (distance >= least) continue;
      least = distance;
      best = handle;
    }
    return best;
  }

  /** Point in space under the pointer that the handle could move to. */
  #under(event: PointerEvent, handle: Handle, from: Vec3): Vec3 | null {
    const { left, top, width, height } = this.#host.getBoundingClientRect();
    const pointer = new Vector2(
      (2 * (event.clientX - left)) / width - 1,
      1 - (2 * (event.clientY - top)) / height,
    );
    this.#raycaster.setFromCamera(pointer, this.#camera);
    const { origin, direction } = this.#raycaster.ray;
    const [start, ahead]: Vec3[] = [origin, direction].map(({ x, y, z }): Vec3 => [x, y, z]);
    if (handle.axes === 'xy') return onHorizontalPlane(from[2], start, ahead);
    const x = closestAlongX(from, start, ahead);
    return x === null ? null : [x, from[1], from[2]];
  }
}

interface Marker {
  sprite: Sprite;
  /** Draws it in the colors of the theme. */
  draw(): void;
}

/**
 * A small picture that always faces the camera and shows through the airplane. The names are on
 * opposite sides, so they do not cover each other in any of the three views.
 */
function marker(name: string, nameSide: 'left' | 'right', drawSign: (context: CanvasRenderingContext2D) => void): Marker {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 224;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser cannot draw on a canvas');
  context.scale(4, 4);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(new SpriteMaterial({ map: texture, depthTest: false }));
  sprite.renderOrder = 3;
  sprite.visible = false;
  const draw = () => {
    context.clearRect(0, 0, 56, 56);
    drawSign(context);
    context.font = '600 11px system-ui, sans-serif';
    context.textAlign = nameSide === 'left' ? 'right' : 'left';
    const nameX = nameSide === 'left' ? 17 : 39;
    context.lineWidth = 3;
    context.strokeStyle = styleOf('paper');
    context.strokeText(name, nameX, 32);
    context.fillText(name, nameX, 32);
    texture.needsUpdate = true;
  };
  return { sprite, draw };
}

/** The usual sign: a circle with two black and two white quarters. */
function drawCenterOfGravity(context: CanvasRenderingContext2D): void {
  const quarter = Math.PI / 2;
  for (let i = 0; i < 4; i++) {
    context.fillStyle = styleOf(i % 2 ? 'field' : 'ink');
    context.beginPath();
    context.moveTo(28, 28);
    context.arc(28, 28, 10, i * quarter, (i + 1) * quarter);
    context.fill();
  }
  context.strokeStyle = context.fillStyle = styleOf('ink');
  context.lineWidth = 1.5;
  context.beginPath();
  context.arc(28, 28, 10, 0, 4 * quarter);
  context.stroke();
}

function drawNeutralPoint(context: CanvasRenderingContext2D): void {
  context.strokeStyle = context.fillStyle = styleOf('balance');
  context.lineWidth = 2.5;
  context.beginPath();
  context.arc(28, 28, 8, 0, 2 * Math.PI);
  context.moveTo(28, 17);
  context.lineTo(28, 39);
  context.stroke();
}
