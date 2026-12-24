import { factorize, type LuFactors, solveLinear } from '../lu.ts';
import { distances, type Panels } from './outline.ts';

// Flow without friction around an airfoil: a sheet of vortices on the outline whose strength is the
// speed on the surface, because the air inside stands still. Friction comes in through sources.
// Everything is for a chord and an airspeed of one.
//
// The unknown strengths follow from no flow through any panel. The flow through a panel is the
// difference of the stream function at its two ends, so the integrals are those of XFOIL (Drela 1989).

/** Closer than this, both ends of a trailing edge count as one point. */
const SHARP = 1e-5;
const TINY = 1e-9;

export interface Potential {
  panels: Panels;
  /** Thickness of the trailing edge across the flow, 0 for a sharp one. */
  gap: number;
  /** Speeds on the surface at the angles 0 and 90 degrees. Any other angle is their combination. */
  basis: readonly [Float64Array, Float64Array];
  factors: LuFactors;
  edge: Edge | null;
  /** Only with a sharp trailing edge: a place just inside of it and the direction in which it points. */
  inside: Inside | null;
}

interface Inside {
  x: number;
  z: number;
  toX: number;
  toZ: number;
}

/** Blunt trailing edge: the air behind it is dead, so it acts as a source and a vortex together. */
interface Edge {
  /** Parts of the mean speed at the edge. */
  source: number;
  vortex: number;
}

export function potentialOf(panels: Panels): Potential {
  const { x, z } = panels;
  const size = x.length;
  const last = size - 1;
  const [gapX, gapZ] = [x[0] - x[last], z[0] - z[last]];
  const width = Math.hypot(gapX, gapZ);

  // Middle direction in which both walls leave the airfoil.
  const top = unit(x[0] - x[1], z[0] - z[1]);
  const bottom = unit(x[last] - x[last - 1], z[last] - z[last - 1]);
  const [outX, outZ] = unit(top[0] + bottom[0], top[1] + bottom[1]);
  const edge = width < SHARP ? null : { source: (outX * gapZ - outZ * gapX) / width, vortex: (outX * gapX + outZ * gapZ) / width };

  const depth = 0.1 * Math.min(Math.hypot(x[0] - x[1], z[0] - z[1]), Math.hypot(x[last] - x[last - 1], z[last] - z[last - 1]));
  const inside = edge ? null : { x: x[0] - depth * outX, z: z[0] - depth * outZ, toX: outX, toZ: outZ };

  const matrix = new Float64Array(size * size);
  for (let i = 0; i < last; i++) {
    const row = i * size;
    for (let j = 0; j < last; j++) {
      const [first, second] = vortexFlux(panels, i, x[j], z[j], x[j + 1], z[j + 1]);
      matrix[row + j] += first;
      matrix[row + j + 1] += second;
    }
    if (edge) {
      const [first, second] = vortexFlux(panels, i, x[last], z[last], x[0], z[0]);
      const each = ((first + second) * edge.vortex + sourceFlux(panels, i, x[last], z[last], x[0], z[0]) * edge.source) / 2;
      matrix[row + last] += each;
      matrix[row] -= each;
    }
  }
  if (!edge) {
    // With a sharp edge the flows through all panels sum to zero, so one of the equations says
    // nothing new. Instead the air stands still just inside the edge, the same as in XFOIL.
    const row = (last - 1) * size;
    matrix.fill(0, row, row + size);
    for (let j = 0; j < last; j++) {
      const [first, second] = vortexVelocity(inside!.x, inside!.z, x[j], z[j], x[j + 1], z[j + 1]);
      matrix[row + j] += first[0] * outX + first[1] * outZ;
      matrix[row + j + 1] += second[0] * outX + second[1] * outZ;
    }
  }
  matrix[last * size] = 1; // Kutta: the same speed leaves both sides
  matrix[last * size + last] = 1;

  const factors = factorize(matrix, size);
  const against = (flow: (i: number) => number, atEdge: number) =>
    solveLinear(factors, Float64Array.from({ length: size }, (_, i) => (i === last ? 0 : inside && i === last - 1 ? -atEdge : -flow(i))));
  return {
    panels,
    gap: edge ? edge.source * width : 0,
    basis: [against((i) => z[i + 1] - z[i], outX), against((i) => x[i] - x[i + 1], outZ)],
    factors,
    edge,
    inside,
  };
}

/** Speed on the surface, positive from the trailing edge over the top to the nose and back. */
export function surfaceSpeed({ basis }: Potential, alpha: number): Float64Array {
  const [cos, sin] = [Math.cos(alpha), Math.sin(alpha)];
  return basis[0].map((value, i) => value * cos + basis[1][i] * sin);
}

export interface Coefficients {
  cl: number;
  cm: number;
}

/** Lift and moment about the quarter chord from the pressure on the outline. */
export function pressureForces({ x, z }: Panels, speed: Float64Array, alpha: number): Coefficients {
  const [cos, sin] = [Math.cos(alpha), Math.sin(alpha)];
  const size = x.length;
  let [cl, cm] = [0, 0];
  for (let i = 0; i < size; i++) {
    const j = (i + 1) % size;
    const [dx, dz] = [x[j] - x[i], z[j] - z[i]];
    const [here, there] = [1 - speed[i] ** 2, 1 - speed[j] ** 2];
    cl += ((here + there) / 2) * (dx * cos + dz * sin);
    const arm = (k: number) => dx * (x[k] - 0.25) + dz * z[k];
    // Pressure changes along a straight line, so its moment is exact with these weights.
    cm -= (here * (2 * arm(i) + arm(j)) + there * (arm(i) + 2 * arm(j))) / 6;
  }
  return { cl, cm };
}

export interface Wake {
  /** Points from the trailing edge downstream. */
  x: Float64Array;
  z: Float64Array;
  s: Float64Array;
}

/** Streamline that leaves the trailing edge, one chord long. */
export function wakeOf(potential: Potential, alpha: number, count: number): Wake {
  const { x: xs, z: zs, s: along } = potential.panels;
  const last = xs.length - 1;
  const strength = surfaceSpeed(potential, alpha);
  const start = (along[1] - along[0] + along[last] - along[last - 1]) / 2;
  const growth = growthFor(start, 1, count - 1);
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  x[0] = (xs[0] + xs[last]) / 2 + 1e-5;
  z[0] = (zs[0] + zs[last]) / 2;
  const direction = (px: number, pz: number): [number, number] => unit(...velocityAt(potential, strength, alpha, px, pz));
  // At the edge itself the flow leaves in the middle between both walls.
  const leaving = unit(xs[0] - xs[1] + xs[last] - xs[last - 1], zs[0] - zs[1] + zs[last] - zs[last - 1]);
  for (let i = 1, step = start; i < count; i++, step *= growth) {
    const from = i === 1 ? leaving : direction(x[i - 1], z[i - 1]);
    const to = direction(x[i - 1] + step * from[0], z[i - 1] + step * from[1]);
    const [dx, dz] = unit(from[0] + to[0], from[1] + to[1]);
    x[i] = x[i - 1] + step * dx;
    z[i] = z[i - 1] + step * dz;
  }
  return { x, z, s: distances(x, z) };
}

/** Ratio of neighbouring steps, so that `count` of them starting with `first` make up the total. */
function growthFor(first: number, total: number, count: number): number {
  let [low, high] = [1, 3];
  for (let i = 0; i < 60; i++) {
    const ratio = (low + high) / 2;
    if ((first * (ratio ** count - 1)) / (ratio - 1) < total) low = ratio;
    else high = ratio;
  }
  return (low + high) / 2;
}

export function velocityAt({ panels, edge }: Potential, strength: Float64Array, alpha: number, px: number, pz: number): [number, number] {
  const { x, z } = panels;
  const last = x.length - 1;
  let [u, w] = [Math.cos(alpha), Math.sin(alpha)];
  const add = (weight: number, [du, dw]: readonly [number, number]) => {
    u += weight * du;
    w += weight * dw;
  };
  for (let j = 0; j < last; j++) {
    const [first, second] = vortexVelocity(px, pz, x[j], z[j], x[j + 1], z[j + 1]);
    add(strength[j], first);
    add(strength[j + 1], second);
  }
  if (edge) {
    const mean = (strength[last] - strength[0]) / 2;
    const [first, second] = vortexVelocity(px, pz, x[last], z[last], x[0], z[0]);
    add(mean * edge.vortex, first);
    add(mean * edge.vortex, second);
    const [near, far] = sourceVelocity(px, pz, x[last], z[last], x[0], z[0]);
    add(mean * edge.source, near);
    add(mean * edge.source, far);
  }
  return [u, w];
}

export interface Coupling {
  /** Speeds without friction on the airfoil and then in the wake. */
  speed: Float64Array;
  /**
   * How the pushed away air changes them (row-major, square): the change of speed i is the sum over j
   * of response[i, j] times speed j times displacement thickness j.
   */
  response: Float64Array;
  size: number;
}

/** What the layer at the surface does to the flow outside, for one angle and its wake. */
export function couplingOf(potential: Potential, wake: Wake, alpha: number, airfoil: Float64Array): Coupling {
  const { panels, edge } = potential;
  const { x, z, s } = panels;
  const n = x.length;
  const m = wake.x.length;
  const size = n + m;
  const strength = surfaceSpeed(potential, alpha);

  // Speeds on the airfoil. The part of its own panels does not change with the angle, see airfoilResponse.
  const response = new Float64Array(size * size);
  for (let i = 0; i < n; i++) response.set(airfoil.subarray(i * n, (i + 1) * n), i * size);
  for (let k = 0; k < m - 1; k++) {
    const change = answerTo(potential, wake.x[k], wake.z[k], wake.x[k + 1], wake.z[k + 1]);
    const length = wake.s[k + 1] - wake.s[k];
    for (let i = 0; i < n; i++) {
      response[i * size + n + k + 1] += change[i] / length;
      response[i * size + n + k] -= change[i] / length;
    }
  }

  // Speeds in the wake, along its direction. The first point has the speed of the trailing edge.
  const speed = new Float64Array(size);
  speed.set(strength);
  speed[n] = (strength[n - 1] - strength[0]) / 2;
  for (let j = 0; j < size; j++) response[n * size + j] = (response[(n - 1) * size + j] - response[j]) / 2;

  for (let i = 1; i < m; i++) {
    const row = (n + i) * size;
    const [px, pz] = [wake.x[i], wake.z[i]];
    const next = Math.min(i + 1, m - 1);
    const [tx, tz] = unit(wake.x[next] - wake.x[i - 1], wake.z[next] - wake.z[i - 1]);
    const along = ([u, w]: readonly [number, number]) => u * tx + w * tz;

    const vortices = new Float64Array(n);
    for (let j = 0; j < n - 1; j++) {
      const [first, second] = vortexVelocity(px, pz, x[j], z[j], x[j + 1], z[j + 1]);
      vortices[j] += along(first);
      vortices[j + 1] += along(second);
      const [near, far] = sourceVelocity(px, pz, x[j], z[j], x[j + 1], z[j + 1]);
      const source = (along(near) + along(far)) / (s[j + 1] - s[j]);
      response[row + j + 1] += source;
      response[row + j] -= source;
    }
    if (edge) {
      const [first, second] = vortexVelocity(px, pz, x[n - 1], z[n - 1], x[0], z[0]);
      const [near, far] = sourceVelocity(px, pz, x[n - 1], z[n - 1], x[0], z[0]);
      const each = ((along(first) + along(second)) * edge.vortex + (along(near) + along(far)) * edge.source) / 2;
      vortices[n - 1] += each;
      vortices[0] -= each;
    }
    speed[n + i] = Math.cos(alpha) * tx + Math.sin(alpha) * tz;
    for (let k = 0; k < n; k++) {
      speed[n + i] += vortices[k] * strength[k];
      for (let j = 0; j < size; j++) response[row + j] += vortices[k] * response[k * size + j];
    }

    // Sources of the wake itself change along a straight line, or the speed at the corners would be infinite.
    const add = (corner: number, weight: number) => {
      // Strength at a corner: mean of both panels. The last one fades to zero.
      if (corner === m - 1) return;
      const panelsAround = corner === 0 ? [0] : [corner - 1, corner];
      for (const k of panelsAround) {
        const share = weight / panelsAround.length / (wake.s[k + 1] - wake.s[k]);
        response[row + n + k + 1] += share;
        response[row + n + k] -= share;
      }
    };
    for (let k = 0; k < m - 1; k++) {
      const [near, far] = sourceVelocity(px, pz, wake.x[k], wake.z[k], wake.x[k + 1], wake.z[k + 1]);
      add(k, along(near));
      add(k + 1, along(far));
    }
  }
  return { speed, response, size };
}

/** Change of the speeds on the airfoil when a source panel with the strength one appears. */
function answerTo({ panels, factors, inside }: Potential, x1: number, z1: number, x2: number, z2: number): Float64Array {
  const n = panels.x.length;
  const flux = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) flux[i] = -sourceFlux(panels, i, x1, z1, x2, z2);
  if (inside) {
    const [near, far] = sourceVelocity(inside.x, inside.z, x1, z1, x2, z2);
    flux[n - 2] = -((near[0] + far[0]) * inside.toX + (near[1] + far[1]) * inside.toZ);
  }
  return solveLinear(factors, flux);
}

/** Response of the speeds on the airfoil to the air pushed away on the airfoil (row-major). */
export function airfoilResponse(potential: Potential): Float64Array {
  const { x, z, s } = potential.panels;
  const n = x.length;
  const response = new Float64Array(n * n);
  for (let k = 0; k < n - 1; k++) {
    const change = answerTo(potential, x[k], z[k], x[k + 1], z[k + 1]);
    for (let i = 0; i < n; i++) {
      response[i * n + k + 1] += change[i] / (s[k + 1] - s[k]);
      response[i * n + k] -= change[i] / (s[k + 1] - s[k]);
    }
  }
  return response;
}

// Integrals over one panel from (x1, z1) to (x2, z2). `a` is measured along the panel, `h` to its left,
// where the inside of the airfoil is.

/** Flow through panel i caused by vortices with the strength one at the first and at the second end. */
function vortexFlux({ x, z }: Panels, i: number, x1: number, z1: number, x2: number, z2: number): [number, number] {
  const [a1, a2] = vortexStream(x[i], z[i], x1, z1, x2, z2);
  const [b1, b2] = vortexStream(x[i + 1], z[i + 1], x1, z1, x2, z2);
  return [b1 - a1, b2 - a2];
}

function vortexStream(px: number, pz: number, x1: number, z1: number, x2: number, z2: number): [number, number] {
  const length = Math.hypot(x2 - x1, z2 - z1);
  const [tx, tz] = [(x2 - x1) / length, (z2 - z1) / length];
  const a = (px - x1) * tx + (pz - z1) * tz;
  const h = (pz - z1) * tx - (px - x1) * tz;
  const r1 = Math.max(TINY, Math.hypot(a, h));
  const r2 = Math.max(TINY, Math.hypot(a - length, h));
  const angle = r1 === TINY || r2 === TINY ? 0 : Math.atan2(h, a - length) - Math.atan2(h, a);
  const whole = a * Math.log(r1) - (a - length) * Math.log(r2) - length + h * angle;
  const moment = a * whole - (r1 ** 2 * (Math.log(r1) / 2 - 0.25) - r2 ** 2 * (Math.log(r2) / 2 - 0.25));
  const second = -moment / length / (2 * Math.PI);
  return [-whole / (2 * Math.PI) - second, second];
}

/** Flow through panel i caused by a source panel with the strength one. */
function sourceFlux({ x, z }: Panels, i: number, x1: number, z1: number, x2: number, z2: number): number {
  const length = Math.hypot(x2 - x1, z2 - z1);
  const [tx, tz] = [(x2 - x1) / length, (z2 - z1) / length];
  const stream = (px: number, pz: number) => {
    const a = (px - x1) * tx + (pz - z1) * tz;
    let h = (pz - z1) * tx - (px - x1) * tz;
    const [r1, r2] = [Math.hypot(a, h), Math.hypot(a - length, h)];
    if (r1 < TINY || r2 < TINY) h = 0; // its own corner, seen from the inside
    const value =
      a * Math.atan2(h, a) - (a - length) * Math.atan2(h, a - length) + (h === 0 ? 0 : h * Math.log(r1 / r2));
    return { a, h, value };
  };
  const from = stream(x[i], z[i]);
  const to = stream(x[i + 1], z[i + 1]);
  let turns = to.value - from.value;
  // The angle jumps by a full turn behind the source, although no air appears there.
  if (from.h >= 0 !== to.h >= 0) {
    const across = from.a + ((to.a - from.a) * from.h) / (from.h - to.h);
    if (across < length / 2) turns += from.h >= 0 ? 2 * Math.PI * length : -2 * Math.PI * length;
  }
  return turns / (2 * Math.PI);
}

type Pair = [readonly [number, number], readonly [number, number]];

/** Velocity at a point from vortices with the strength one at the first and at the second end. */
function vortexVelocity(px: number, pz: number, x1: number, z1: number, x2: number, z2: number): Pair {
  const { tx, tz, logarithm, angle, logMoment, angleMoment } = integrals(px, pz, x1, z1, x2, z2);
  const turn = (along: number, left: number) => [along * tx - left * tz, along * tz + left * tx] as const;
  return [turn(angleMoment - angle, logarithm - logMoment), turn(-angleMoment, logMoment)];
}

/** The same for sources. */
function sourceVelocity(px: number, pz: number, x1: number, z1: number, x2: number, z2: number): Pair {
  const { tx, tz, logarithm, angle, logMoment, angleMoment } = integrals(px, pz, x1, z1, x2, z2);
  const turn = (along: number, left: number) => [along * tx - left * tz, along * tz + left * tx] as const;
  return [turn(logarithm - logMoment, angle - angleMoment), turn(logMoment, angleMoment)];
}

function integrals(px: number, pz: number, x1: number, z1: number, x2: number, z2: number) {
  const length = Math.hypot(x2 - x1, z2 - z1);
  const [tx, tz] = [(x2 - x1) / length, (z2 - z1) / length];
  const a = (px - x1) * tx + (pz - z1) * tz;
  const h = (pz - z1) * tx - (px - x1) * tz;
  const r1 = Math.max(TINY, Math.hypot(a, h));
  const r2 = Math.max(TINY, Math.hypot(a - length, h));
  const logarithm = Math.log(r1 / r2) / (2 * Math.PI);
  const angle = r1 === TINY || r2 === TINY ? 0 : (Math.atan2(h, a - length) - Math.atan2(h, a)) / (2 * Math.PI);
  return {
    tx,
    tz,
    logarithm,
    angle,
    logMoment: (a * logarithm + h * angle) / length - 1 / (2 * Math.PI),
    angleMoment: (a * angle - h * logarithm) / length,
  };
}

function unit(x: number, z: number): [number, number] {
  const length = Math.hypot(x, z);
  return [x / length, z / length];
}
