import { geometryToBody } from '../core/axes.ts';
import type { FlightState } from '../core/flight.ts';
import type { Mesh } from '../core/mesh.ts';
import { rotate } from '../core/quaternion.ts';
import { add, dot, scale, sub, type Vec3 } from '../core/vec3.ts';

// Where things are in the picture of a flight, without any drawing.
//
//   simulation: x north, y east, z down
//   view:       x south, y east, z up
//
// It is the same turn by 180 degrees about y as between the body and the geometry axes. An airplane
// that flies level to the north therefore looks exactly like in the editor.

/** Earth axes to the axes of the view. It is its own inverse. */
export const toView = geometryToBody;

/** Position and attitude of the drawing, which has its origin at the leading edge of the wing root. */
export interface DrawingPose {
  position: Vec3;
  /** In the order that Three.js uses. */
  quaternion: [x: number, y: number, z: number, w: number];
}

/** The airplane turns about its CG, given in geometry axes. */
export function drawingPose({ position, attitude }: Pick<FlightState, 'position' | 'attitude'>, center: Vec3): DrawingPose {
  const [w, x, y, z] = attitude;
  const origin = add(position, rotate(attitude, geometryToBody(scale(center, -1))));
  return { position: toView(origin), quaternion: [-x, y, -z, w] };
}

/** Piece of a skin over one strip of the solver. Fractions of the way from the inner to the outer end. */
export interface Slice {
  strip: number;
  from: number;
  to: number;
}

/**
 * Cuts a skin where the strips of the solver end. `inner` and `outer` are the ends of its leading
 * edge. The side is -1 for the left half of a mirrored surface, 1 for the right one, 0 for a single fin.
 */
export function slicesOf(
  { surfaceOfStrip, vortexStart, vortexEnd }: Mesh,
  surface: number,
  side: -1 | 0 | 1,
  inner: Vec3,
  outer: Vec3,
): Slice[] {
  // Seen from the front, where the strips are not shifted by the sweep.
  const [, y, z] = sub(outer, inner);
  const along: Vec3 = [0, y, z];
  const slices: Slice[] = [];
  surfaceOfStrip.forEach((owner, strip) => {
    if (owner !== surface) return;
    const ends = [vortexStart, vortexEnd].map((points): Vec3 => [0, points[3 * strip + 1], points[3 * strip + 2]]);
    if (side * (ends[0][1] + ends[1][1]) < 0) return;
    const [a, b] = ends.map((end) => dot(sub(end, inner), along) / dot(along, along));
    const [from, to] = [Math.max(0, Math.min(a, b)), Math.min(1, Math.max(a, b))];
    if (to - from > 1e-6) slices.push({ strip, from, to });
  });
  return slices.sort((a, b) => a.from - b.from);
}

/** Where a camera is and where it looks, view axes. It is always level. */
export interface Look {
  eye: Vec3;
  target: Vec3;
  /** Field of view across the shorter side of the picture [rad]. */
  fov: number;
}

const EYES = 1.7;
/** Place of the pilot against the place of the throw [m]. */
const PILOT = { behind: 2.5, left: 5 };
const PILOT_FOV = 0.8;
/** The pilot starts to zoom in at this many spans. Further away the airplane shrinks with the root of the distance. */
const ZOOM_FROM = 5;
/** The picture widens at most this much to keep the ground in it. */
const WIDEN = 1.2;
/** The airplane gets at most this far from the middle, 1 is the edge. */
const OFF_CENTER = 0.6;
const HEAD_LAG = 0.07;

/** Stands on the ground and turns to the airplane. */
export class PilotCamera {
  readonly #place: Vec3;
  readonly #zoomFrom: number;
  #yaw: number | null = null;
  #pitch = 0;

  constructor(heading: number, span: number) {
    const [north, east] = [Math.cos(heading), Math.sin(heading)];
    const { behind, left } = PILOT;
    this.#place = [-behind * north + left * east, -behind * east - left * north, -EYES];
    this.#zoomFrom = ZOOM_FROM * span;
  }

  /**
   * `position` of the airplane in earth axes. With `share` below 1 the picture shows only that part
   * of the usual view, for small screens where the airplane would have too few pixels.
   */
  follow(position: Vec3, dt: number, share = 1): Look {
    const [north, east, down] = sub(position, this.#place);
    const across = Math.hypot(north, east);
    const elevation = Math.atan2(-down, across);
    const zoom = Math.min(1, Math.sqrt(this.#zoomFrom / Math.hypot(across, down)));
    const zoomed = Math.atan(Math.tan(PILOT_FOV / 2) * zoom * share);
    const half = Math.min(Math.max(zoomed, elevation / 1.4), WIDEN * zoomed);

    // Looks lower than the airplane is, so the ground stays in the picture as long as possible.
    const pitch = Math.min(1.4, Math.max(elevation * (elevation > 0 ? OFF_CENTER : 1), elevation - OFF_CENTER * half));
    const yaw = Math.atan2(east, north);
    if (this.#yaw === null) {
      this.#yaw = yaw;
      this.#pitch = pitch;
    }
    // The head is a little late, but never so much that the airplane leaves the picture. Right
    // above the pilot any direction is good, so there is time to turn around.
    const lag = Math.exp(-dt / HEAD_LAG);
    const most = (0.5 * half) / Math.max(0.05, Math.cos(elevation));
    this.#yaw = yaw - clamp(turnBetween(this.#yaw, yaw) * lag, most);
    this.#pitch = pitch - clamp((pitch - this.#pitch) * lag, 0.3 * half);
    return look(this.#place, this.#yaw, this.#pitch, 2 * half);
  }
}

const CHASE_FOV = 0.9;
const CHASE_LAG = 0.4;
/** Fastest turn of the camera around the airplane [rad/s]. */
const CHASE_TURN = 3;
/** How much the camera looks down in level flight [rad]. */
const CHASE_DOWN = 0.25;
/** It follows a part of the climb angle, within limits that keep the horizon in the picture [rad]. */
const CHASE_CLIMB = { share: 0.45, up: 0.45, down: 0.15 };
/** Time of flight towards the camera before it goes around [s]. The top of a loop is over sooner. */
const PATIENCE = 2;
const LOWEST = 0.5;

/** Flies behind the airplane, along its path and not along its nose. */
export class ChaseCamera {
  readonly #distance: number;
  #yaw: number;
  #climb = 0;
  #against = 0;

  /** `size` is the larger of the span and the length [m]. */
  constructor(heading: number, size: number) {
    this.#yaw = heading;
    this.#distance = 0.7 + 2.4 * size;
  }

  /** Position and velocity of the airplane in earth axes. */
  follow(position: Vec3, [north, east, down]: Vec3, dt: number): Look {
    const speed = Math.hypot(north, east, down);
    if (speed > 0.1) {
      // The course means little when the airplane hardly moves or goes straight up or down.
      const trust = Math.min(1, speed / 3);
      const level = (Math.hypot(north, east) / speed) ** 2;
      const turn = turnBetween(this.#yaw, Math.atan2(east, north));
      // The second half of a loop goes back towards the camera, which is no reason to go around.
      this.#against = Math.abs(turn) > 1.8 ? this.#against + dt : 0;
      if (this.#against === 0 || this.#against > PATIENCE) {
        this.#yaw += clamp(turn * (1 - Math.exp((-dt * trust * level) / CHASE_LAG)), CHASE_TURN * dt);
      }
      const climb = CHASE_CLIMB.share * trust * Math.asin(clamp(-down / speed, 1));
      const allowed = Math.max(-CHASE_CLIMB.down, Math.min(CHASE_CLIMB.up, climb));
      this.#climb += (allowed - this.#climb) * (1 - Math.exp(-dt / CHASE_LAG));
    }
    const back = scale(ahead(this.#yaw, this.#climb - CHASE_DOWN), -this.#distance);
    const eye = add(position, back);
    // The target is a little above the airplane, so there is more to see of what comes.
    const target: Vec3 = [position[0], position[1], position[2] - 0.08 * this.#distance];
    return { eye: toView([eye[0], eye[1], Math.min(-LOWEST, eye[2])]), target: toView(target), fov: CHASE_FOV };
  }
}

/** Unit vector in earth axes. Yaw as on a compass, pitch above the horizon. */
const ahead = (yaw: number, pitch: number): Vec3 => [
  Math.cos(pitch) * Math.cos(yaw),
  Math.cos(pitch) * Math.sin(yaw),
  -Math.sin(pitch),
];

const look = (eye: Vec3, yaw: number, pitch: number, fov: number): Look => ({
  eye: toView(eye),
  target: toView(add(eye, ahead(yaw, pitch))),
  fov,
});

const clamp = (value: number, most: number): number => Math.max(-most, Math.min(most, value));

/** The shorter way around, from -pi to pi. */
function turnBetween(from: number, to: number): number {
  const turn = (to - from) % (2 * Math.PI);
  return turn > Math.PI ? turn - 2 * Math.PI : turn < -Math.PI ? turn + 2 * Math.PI : turn;
}
