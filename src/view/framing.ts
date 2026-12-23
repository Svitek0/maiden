import { type Box3, type PerspectiveCamera, Vector3 } from 'three';

export interface Pose {
  position: Vector3;
  /** What the camera looks at. */
  target: Vector3;
}

const UP = new Vector3(0, 0, 1);

/** Where the camera has to be to see all points from the given direction, just far enough. */
export function framing(points: readonly Vector3[], direction: Vector3, { fov, aspect }: PerspectiveCamera): Pose {
  const toCamera = direction.clone().normalize();
  const right = new Vector3().crossVectors(UP, toCamera).normalize();
  const up = new Vector3().crossVectors(toCamera, right);
  // The middle of the points as they are seen, not in space: a diagonal wing would sit in a corner.
  const target = new Vector3();
  for (const axis of [right, up, toCamera]) {
    let [low, high] = [Infinity, -Infinity];
    for (const point of points) {
      const along = point.dot(axis);
      low = Math.min(low, along);
      high = Math.max(high, along);
    }
    target.addScaledVector(axis, (low + high) / 2);
  }
  const slope = Math.tan(((fov / 2) * Math.PI) / 180);
  const offset = new Vector3();
  let distance = 0;
  for (const point of points) {
    offset.copy(point).sub(target);
    const aside = Math.max(Math.abs(offset.dot(right)) / aspect, Math.abs(offset.dot(up)));
    distance = Math.max(distance, offset.dot(toCamera) + aside / slope);
  }
  return { position: target.clone().addScaledVector(toCamera, 1.1 * distance), target };
}

export const cornersOf = ({ min, max }: Box3): Vector3[] =>
  Array.from({ length: 8 }, (_, i) => new Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z));
