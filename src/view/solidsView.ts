import {
  Box3,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Body } from '../core/solids.ts';
import { onThemeChange, styleOf } from '../theme.ts';
import { cornersOf, framing, type Pose } from './framing.ts';
import { bodyShape, type Detail, spotOf } from './solidShapes.ts';

/** Half of what a close look shows [m]. */
const CLOSE = 0.02;
const MOVE_TIME = 350; // [ms]

/** Preview of the bodies for the export. Lives as long as its dialog. */
export class SolidsView {
  readonly #host: HTMLElement;
  readonly #renderer = new WebGLRenderer({ antialias: true });
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(30, 1, 0.01, 100);
  readonly #controls: OrbitControls;
  readonly #model = new Group();
  // Pushed back a little in depth, otherwise the skin covers parts of its own outline.
  readonly #surface = new MeshStandardMaterial({ roughness: 0.75, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  readonly #control = this.#surface.clone();
  readonly #lines = new LineBasicMaterial();
  readonly #observer = new ResizeObserver(() => this.#resize());
  readonly #stopRecoloring: () => void;
  #bodies: readonly Body[] = [];
  #detail: Detail | null = null;
  /** Side from which the whole model was last seen. */
  #direction = new Vector3(1, 0.5, 0.85);
  #move: { from: Pose; to: Pose; since: number } | null = null;
  #isDrawPlanned = false;

  constructor(host: HTMLElement) {
    this.#host = host;
    const canvas = this.#renderer.domElement;
    canvas.setAttribute('aria-label', 'Preview of the model. The bodies are listed below it.');
    host.append(canvas);
    this.#camera.up.set(0, 0, 1); // Three.js expects y up, our geometry has z up
    const sun = new DirectionalLight(0xffffff, 1.8);
    sun.position.set(-1, 1.5, 3);
    this.#scene.add(new HemisphereLight(0xffffff, 0xb9c4c4, 2), sun, this.#model);
    this.#controls = new OrbitControls(this.#camera, canvas);
    this.#controls.minDistance = 0.03;
    this.#controls.maxDistance = 20;
    this.#controls.addEventListener('change', () => this.#requestDraw());
    this.#controls.addEventListener('start', () => (this.#move = null)); // a hand is stronger than the animation
    this.#controls.addEventListener('end', () => {
      if (!this.#detail) this.#direction = this.#camera.position.clone().sub(this.#controls.target);
    });
    this.#recolor();
    this.#stopRecoloring = onThemeChange(() => this.#recolor());
    this.#observer.observe(host);
  }

  show(bodies: readonly Body[]): void {
    const isOther = bodies.map(({ name }) => name).join() !== this.#bodies.map(({ name }) => name).join();
    this.#bodies = bodies;
    this.#clear();
    for (const body of bodies) {
      const { skin, lines } = bodyShape(body);
      this.#model.add(new Mesh(skin, body.isControl ? this.#control : this.#surface), new LineSegments(lines, this.#lines));
    }
    if (isOther) this.#frame(false);
    this.#requestDraw();
  }

  /** Goes close to a detail, or back to the whole model with null. */
  look(detail: Detail | null): void {
    if (detail === this.#detail) return;
    this.#detail = detail;
    this.#frame(true);
  }

  dispose(): void {
    this.#observer.disconnect();
    this.#stopRecoloring();
    this.#move = null;
    this.#clear();
    this.#controls.dispose();
    for (const material of [this.#surface, this.#control, this.#lines]) material.dispose();
    this.#renderer.dispose();
    this.#renderer.forceContextLoss(); // browsers allow only a few of them at once
  }

  #clear(): void {
    for (const child of this.#model.children) if (child instanceof Mesh || child instanceof LineSegments) child.geometry.dispose();
    this.#model.clear();
  }

  #recolor(): void {
    this.#surface.color.set(styleOf('skin'));
    this.#control.color.set(styleOf('moving'));
    this.#lines.color.set(styleOf('ink'));
    this.#scene.background = new Color(styleOf('paper'));
    this.#requestDraw();
  }

  /** Points the camera at the model or at the chosen detail. */
  #frame(isSlow: boolean): void {
    if (this.#bodies.length === 0) return;
    const spot = this.#detail && spotOf(this.#bodies, this.#detail);
    const points = spot
      ? cornersOf(new Box3().setFromCenterAndSize(new Vector3(...spot.place), new Vector3().setScalar(2 * CLOSE)))
      : this.#bodies.flatMap(({ faces }) => faces.flatMap(({ triangles }) => triangles.flat().map((point) => new Vector3(...point))));
    const to = framing(points, spot ? new Vector3(...spot.from) : this.#direction, this.#camera);
    if (isSlow && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#move = { from: { position: this.#camera.position.clone(), target: this.#controls.target.clone() }, to, since: performance.now() };
    } else {
      this.#move = null;
      this.#place(to);
    }
    this.#requestDraw();
  }

  #place({ position, target }: Pose): void {
    this.#camera.position.copy(position);
    this.#controls.target.copy(target);
    this.#controls.update();
  }

  #resize(): void {
    const { clientWidth, clientHeight } = this.#host;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.#renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.#renderer.setSize(clientWidth, clientHeight);
    this.#camera.aspect = clientWidth / clientHeight;
    this.#camera.updateProjectionMatrix();
    this.#frame(false);
    this.#requestDraw();
  }

  #requestDraw(): void {
    if (this.#isDrawPlanned) return;
    this.#isDrawPlanned = true;
    requestAnimationFrame(() => {
      this.#isDrawPlanned = false;
      if (this.#move) {
        const { from, to, since } = this.#move;
        const t = Math.min(1, (performance.now() - since) / MOVE_TIME);
        const eased = t * t * (3 - 2 * t);
        this.#place({ position: from.position.clone().lerp(to.position, eased), target: from.target.clone().lerp(to.target, eased) });
        if (t === 1) this.#move = null;
        else this.#requestDraw();
      }
      this.#renderer.render(this.#scene, this.#camera);
    });
  }
}
