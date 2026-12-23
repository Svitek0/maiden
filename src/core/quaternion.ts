import type { Vec3 } from './vec3.ts';

// Attitude as a unit quaternion. Unlike angles it has no direction in which it breaks down.
// It turns vectors from body axes to earth axes (north, east, down).

export type Quaternion = readonly [w: number, x: number, y: number, z: number];

/** Yaw, then pitch, then roll, as usual in flight mechanics. */
export function fromAngles({ roll, pitch, yaw }: { roll: number; pitch: number; yaw: number }): Quaternion {
  const [cr, sr] = [Math.cos(roll / 2), Math.sin(roll / 2)];
  const [cp, sp] = [Math.cos(pitch / 2), Math.sin(pitch / 2)];
  const [cy, sy] = [Math.cos(yaw / 2), Math.sin(yaw / 2)];
  return [
    cr * cp * cy + sr * sp * sy,
    sr * cp * cy - cr * sp * sy,
    cr * sp * cy + sr * cp * sy,
    cr * cp * sy - sr * sp * cy,
  ];
}

export function toAngles([w, x, y, z]: Quaternion): { roll: number; pitch: number; yaw: number } {
  return {
    roll: Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)),
    pitch: Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - x * z)))),
    yaw: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)),
  };
}

/** Body to earth. v + 2w (q x v) + 2 q x (q x v), with q the vector part. */
export function rotate([w, x, y, z]: Quaternion, [a, b, c]: Vec3): Vec3 {
  const tx = 2 * (y * c - z * b);
  const ty = 2 * (z * a - x * c);
  const tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
}

/** Earth to body. */
export const unrotate = ([w, x, y, z]: Quaternion, v: Vec3): Vec3 => rotate([w, -x, -y, -z], v);

/** Attitude after turning with the given rates [rad/s, body axes] for some time: dq/dt = q * rates / 2. */
export function turned([w, x, y, z]: Quaternion, [p, q, r]: Vec3, time: number): Quaternion {
  const angle = Math.hypot(p, q, r) * time;
  // sin(angle / 2) / |rates|, which stays exact for the smallest turns.
  const k = angle < 1e-6 ? time / 2 : (Math.sin(angle / 2) / angle) * time;
  const c = Math.cos(angle / 2);
  const [a, b, d] = [p * k, q * k, r * k];
  const next = [
    w * c - x * a - y * b - z * d,
    w * a + x * c + y * d - z * b,
    w * b - x * d + y * c + z * a,
    w * d + x * b - y * a + z * c,
  ];
  const size = Math.hypot(...next); // rounding would slowly change the length
  return [next[0] / size, next[1] / size, next[2] / size, next[3] / size];
}
