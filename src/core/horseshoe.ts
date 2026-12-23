/**
 * Adds the velocity induced at point P by a horseshoe vortex of unit circulation.
 *
 * The vortex comes from infinity downstream to A, runs to B and goes back to infinity.
 * Both trailing legs are parallel to the x axis. Biot-Savart law, see docs/notes.md.
 *
 * (ax, ay, az) = P - A, (bx, by, bz) = P - B.
 * coreA, coreB: squared core radius of the leg from A and from B. Inside the core the velocity
 * drops to zero instead of growing without limit.
 *
 * Plain numbers instead of Vec3, because this runs hundreds of thousands of times per solve.
 */
export function addHorseshoeVelocity(
  out: Float64Array,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  coreA: number,
  coreB: number,
): void {
  const a = Math.sqrt(ax * ax + ay * ay + az * az);
  const b = Math.sqrt(bx * bx + by * by + bz * bz);
  let u = 0;
  let v = 0;
  let w = 0;

  // Bound vortex: (a x b) / (|a||b| + a.b) * (1/|a| + 1/|b|).
  // The denominator vanishes on the vortex itself, which induces nothing on its own line.
  const denominator = a * b + ax * bx + ay * by + az * bz;
  if (denominator > 1e-12 * a * b) {
    const k = (1 / a + 1 / b) / denominator;
    u += (ay * bz - az * by) * k;
    v += (az * bx - ax * bz) * k;
    w += (ax * by - ay * bx) * k;
  }

  // Trailing legs: (a x X) = (0, az, -ay), incoming at A, outgoing at B.
  const kA = trailingFactor(ax, ay * ay + az * az, a, coreA);
  const kB = trailingFactor(bx, by * by + bz * bz, b, coreB);
  v += az * kA - bz * kB;
  w += by * kB - ay * kA;

  out[0] += u / (4 * Math.PI);
  out[1] += v / (4 * Math.PI);
  out[2] += w / (4 * Math.PI);
}

/** 1 / (r * (r - x)). Downstream, r - x is a tiny difference, so use r - x = d^2 / (r + x). */
function trailingFactor(x: number, distanceSquared: number, r: number, coreSquared: number): number {
  return x > 0 ? (r + x) / (r * (distanceSquared + coreSquared)) : 1 / (r * (r - x));
}
