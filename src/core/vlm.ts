import type { Airplane, LiftingSurface } from './airplane.ts';
import { airVelocityAt, type FlowState, geometryToBody, toWindAxes } from './axes.ts';
import { addHorseshoeVelocity } from './horseshoe.ts';
import { factorize, type LuFactors, solveLinear } from './lu.ts';
import { buildMesh, type Mesh, type MeshOptions } from './mesh.ts';
import type { Vec3 } from './vec3.ts';

// Vortex lattice method. The derivation is in docs/notes.md.
// Attached, frictionless flow. The wake is straight and parallel to the x axis.

/** Smallest core radius of the trailing legs [m]. Guards against a leg hitting a point exactly. */
const MIN_CORE = 1e-6;

/**
 * Core radius of a wake that passes another surface, as a fraction of its widest strip.
 * A real wake is a continuous sheet. Here it is a row of thin vortices, and one that happens
 * to pass close to a control point of the tail would shift the neutral point by up to 20 mm.
 * With this core the result changes smoothly (measured in docs/notes.md).
 */
const WAKE_CORE = 0.25;

const ORIGIN: Vec3 = [0, 0, 0];
const STILL: FlowState = { speed: 0, alpha: 0, beta: 0, p: 0, q: 0, r: 0 };

/**
 * The six basic flows: air moving along x, y, z and the airplane turning with unit p, q, r
 * about the origin. Any flight state is a sum of them.
 */
const BASIC_FLOWS: ((point: Vec3) => Vec3)[] = [
  () => [1, 0, 0],
  () => [0, 1, 0],
  () => [0, 0, 1],
  (point) => airVelocityAt(point, ORIGIN, { ...STILL, p: 1 }),
  (point) => airVelocityAt(point, ORIGIN, { ...STILL, q: 1 }),
  (point) => airVelocityAt(point, ORIGIN, { ...STILL, r: 1 }),
];

/**
 * Everything that depends only on the geometry. The equations are linear, so the answer to
 * any flight state is a sum of the solutions stored here: six basic flows and then one for
 * every control, in the order of mesh.controls.
 */
export interface VlmModel {
  mesh: Mesh;
  reference: Airplane['reference'];
  /** Circulation of every panel in each solution. */
  circulation: Float64Array[];
  /** Velocity induced at the force point of every bound vortex in each solution (x, y, z triplets). */
  induced: Float64Array[];
  /** Kept so that another solution costs only a fraction of a new model. */
  factors: LuFactors;
  atVortices: Float64Array;
  /** See washFarBehind. */
  farWash: Float64Array;
}

/** Control name to deflection in radians. */
export type Deflections = Readonly<Record<string, number>>;

export interface VlmResult {
  CL: number;
  CY: number;
  /** Induced drag from the Trefftz plane. */
  CDi: number;
  /** Moments about the CG in body axes: roll right, nose up, nose right are positive. */
  Cl: number;
  Cm: number;
  Cn: number;
  /** Circulation of every panel [m^2/s]. */
  circulation: Float64Array;
}

export function createVlm(airplane: Airplane, options: MeshOptions): VlmModel {
  const mesh = buildMesh(airplane, options);
  const { count, controlPoint, normal } = mesh;

  const atControlPoints = influence(mesh, controlPoint);
  const matrix = new Float64Array(count * count);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      const k = 3 * (i * count + j);
      matrix[i * count + j] =
        atControlPoints[k] * normal[3 * i] +
        atControlPoints[k + 1] * normal[3 * i + 1] +
        atControlPoints[k + 2] * normal[3 * i + 2];
    }
  }
  const factors = factorize(matrix, count);
  const circulation = BASIC_FLOWS.map((flow) => {
    const rhs = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const [u, v, w] = flow(pointAt(controlPoint, i));
      rhs[i] = -(u * normal[3 * i] + v * normal[3 * i + 1] + w * normal[3 * i + 2]);
    }
    return solveLinear(factors, rhs);
  });
  // A deflected control tilts the normals aft, as if the panel had more incidence. For a unit
  // slope in a unit flow along x, the air crossing the panel changes by exactly that slope.
  for (const moving of mesh.controls.values()) {
    circulation.push(solveLinear(factors, moving.map((share) => -share)));
  }

  const atVortices = influence(mesh, mesh.forcePoint);
  const induced = circulation.map((gamma) => inducedVelocity(atVortices, gamma));
  const farWash = washFarBehind(mesh, airplane.surfaces);
  return { mesh, reference: airplane.reference, circulation, induced, factors, atVortices, farWash };
}

/**
 * The same airplane with every panel bent by a small extra slope (positive: trailing edge up).
 * The matrix stays, so this costs one solution instead of a new model.
 */
export function withSlopes(model: VlmModel, slopes: Float64Array): VlmModel {
  // Bending changes only the air crossing the panels when it flows along x, the first basic flow.
  const change = solveLinear(model.factors, slopes);
  const changeInduced = inducedVelocity(model.atVortices, change);
  const add = (values: Float64Array, extra: Float64Array) => values.map((value, i) => value + extra[i]);
  const [alongX, ...circulation] = model.circulation;
  const [inducedAlongX, ...induced] = model.induced;
  return {
    ...model,
    circulation: [add(alongX, change), ...circulation],
    induced: [add(inducedAlongX, changeInduced), ...induced],
  };
}

function inducedVelocity(influences: Float64Array, circulation: Float64Array): Float64Array {
  const count = circulation.length;
  const velocity = new Float64Array(3 * count);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      const k = 3 * (i * count + j);
      velocity[3 * i] += influences[k] * circulation[j];
      velocity[3 * i + 1] += influences[k + 1] * circulation[j];
      velocity[3 * i + 2] += influences[k + 2] * circulation[j];
    }
  }
  return velocity;
}

/** Forces and moments in one flight state. The airplane turns about the CG. */
export function evaluateVlm(
  model: VlmModel,
  state: FlowState,
  centerOfGravity: Vec3,
  deflections: Deflections = {},
): VlmResult {
  const { mesh, reference } = model;
  const { count, vortexStart, vortexEnd, forcePoint } = mesh;

  for (const name of Object.keys(deflections)) {
    if (!mesh.controls.has(name)) throw new Error(`Unknown control: ${name}`);
  }
  // Share of each solution: the velocity at the origin, the rates, then the controls.
  const atOrigin = airVelocityAt(ORIGIN, centerOfGravity, state);
  const weights = [...atOrigin, state.p, state.q, state.r];
  // A turned control feels the part of the wind that blows across it, so the sine of its angle.
  for (const name of mesh.controls.keys()) weights.push(atOrigin[0] * Math.sin(deflections[name] ?? 0));
  const circulation = combine(model.circulation, weights);
  const induced = combine(model.induced, weights);

  let fx = 0;
  let fy = 0;
  let fz = 0;
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < count; i++) {
    const at = 3 * i;
    const outer = airVelocityAt(pointAt(forcePoint, i), centerOfGravity, state);
    const u = outer[0] + induced[at];
    const v = outer[1] + induced[at + 1];
    const w = outer[2] + induced[at + 2];

    // Kutta-Joukowski: force per unit density = circulation * (velocity x vortex).
    const lx = vortexEnd[at] - vortexStart[at];
    const ly = vortexEnd[at + 1] - vortexStart[at + 1];
    const lz = vortexEnd[at + 2] - vortexStart[at + 2];
    const px = circulation[i] * (v * lz - w * ly);
    const py = circulation[i] * (w * lx - u * lz);
    const pz = circulation[i] * (u * ly - v * lx);
    fx += px;
    fy += py;
    fz += pz;

    const rx = forcePoint[at] - centerOfGravity[0];
    const ry = forcePoint[at + 1] - centerOfGravity[1];
    const rz = forcePoint[at + 2] - centerOfGravity[2];
    mx += ry * pz - rz * py;
    my += rz * px - rx * pz;
    mz += rx * py - ry * px;
  }

  const pressureArea = 0.5 * state.speed ** 2 * reference.area; // per unit density
  const { lift, side } = toWindAxes([fx, fy, fz], state);
  const [roll, pitch, yaw] = geometryToBody([mx, my, mz]);
  return {
    CL: lift / pressureArea,
    CY: side / pressureArea,
    CDi: trefftzDrag(model, circulation) / pressureArea,
    Cl: roll / (pressureArea * reference.span),
    Cm: pitch / (pressureArea * reference.chord),
    Cn: yaw / (pressureArea * reference.span),
    circulation,
  };
}

/**
 * Velocity at one point of every panel from every horseshoe of unit circulation:
 * [panel that feels it][panel that causes it][x, y, z].
 */
export function influence(mesh: Mesh, points: Float64Array): Float64Array {
  const { count, chordwise, surfaceOfStrip, vortexStart, vortexEnd, wakeStart, wakeEnd } = mesh;
  const strips = surfaceOfStrip.length;
  const wakeCore = wakeCores(mesh);
  const result = new Float64Array(3 * count * count);
  const velocity = new Float64Array(3);

  for (let i = 0; i < count; i++) {
    const x = points[3 * i];
    const y = points[3 * i + 1];
    const z = points[3 * i + 2];
    const surface = surfaceOfStrip[Math.floor(i / chordwise)];

    for (let strip = 0; strip < strips; strip++) {
      const size = surfaceOfStrip[strip] === surface ? 0 : wakeCore[strip];
      const coreA = coreAt(size, x - wakeStart[3 * strip]);
      const coreB = coreAt(size, x - wakeEnd[3 * strip]);

      for (let j = strip * chordwise; j < (strip + 1) * chordwise; j++) {
        velocity.fill(0);
        addHorseshoeVelocity(
          velocity,
          x - vortexStart[3 * j],
          y - vortexStart[3 * j + 1],
          z - vortexStart[3 * j + 2],
          x - vortexEnd[3 * j],
          y - vortexEnd[3 * j + 1],
          z - vortexEnd[3 * j + 2],
          coreA * coreA,
          coreB * coreB,
        );
        result.set(velocity, 3 * (i * count + j));
      }
    }
  }
  return result;
}

/** Full core radius of the wake of every strip. */
export function wakeCores(mesh: Mesh): number[] {
  const { surfaceOfStrip } = mesh;
  const cores = Array.from({ length: Math.max(...surfaceOfStrip) + 1 }, (_, i) => WAKE_CORE * widestStrip(mesh, i));
  return surfaceOfStrip.map((surface) => cores[surface]);
}

/** The core grows from zero at the trailing edge, so nothing jumps when parts are moved. */
export const coreAt = (size: number, downstream: number): number =>
  MIN_CORE + Math.max(0, Math.min(size, downstream));

/** Width of the widest strip of a surface, seen from behind. */
function widestStrip({ surfaceOfStrip, wakeStart, wakeEnd }: Mesh, surface: number): number {
  let widest = 0;
  surfaceOfStrip.forEach((owner, k) => {
    if (owner !== surface) return;
    const dy = wakeEnd[3 * k + 1] - wakeStart[3 * k + 1];
    const dz = wakeEnd[3 * k + 2] - wakeStart[3 * k + 2];
    widest = Math.max(widest, Math.hypot(dy, dz));
  });
  return widest;
}

const pointAt = (points: Float64Array, i: number): Vec3 => [points[3 * i], points[3 * i + 1], points[3 * i + 2]];

function combine(parts: Float64Array[], weights: number[]): Float64Array {
  const sum = new Float64Array(parts[0].length);
  parts.forEach((part, k) => {
    for (let i = 0; i < sum.length; i++) sum[i] += weights[k] * part[i];
  });
  return sum;
}

/**
 * Induced drag per unit density, from the kinetic energy left in the wake far behind. Every
 * strip feels half of the wash there.
 */
function trefftzDrag({ mesh, farWash }: VlmModel, circulation: Float64Array): number {
  const { count, chordwise, wakeStart, wakeEnd } = mesh;
  const strips = count / chordwise;
  const stripCirculation = new Float64Array(strips);
  for (let i = 0; i < count; i++) stripCirculation[Math.floor(i / chordwise)] += circulation[i];

  let drag = 0;
  for (let k = 0; k < strips; k++) {
    const width = Math.hypot(wakeEnd[3 * k + 1] - wakeStart[3 * k + 1], wakeEnd[3 * k + 2] - wakeStart[3 * k + 2]);
    let wash = 0;
    for (let j = 0; j < strips; j++) wash += farWash[k * strips + j] * stripCirculation[j];
    drag -= (stripCirculation[k] * wash * width) / 2;
  }
  return drag;
}

/**
 * Velocity across every strip far behind the airplane from a unit circulation of each strip.
 * Only the trailing legs remain there, so in the y-z plane they are 2D point vortices.
 * Packed [strip that feels it][strip that causes it].
 */
export function washFarBehind(mesh: Mesh, surfaces: readonly LiftingSurface[]): Float64Array {
  const { surfaceOfStrip, wakeStart, wakeEnd, wakePoint } = mesh;
  const strips = surfaceOfStrip.length;
  const widest = surfaces.map((_, surface) => widestStrip(mesh, surface));
  // The wakes of a wing and a tail behind it pass through each other. Thin vortices of one then
  // hit the points of the other by chance, so they get cores of half a strip. A fin on the tip
  // of a wing continues its wake as one sheet, where nothing passes.
  const cores = surfaces.map((a, i) =>
    surfaces.map((b, j) => (i === j || isTipToRoot(a, b) || isTipToRoot(b, a) ? MIN_CORE : Math.hypot(widest[i], widest[j]) / 2)),
  );
  const wash = new Float64Array(strips * strips);
  for (let k = 0; k < strips; k++) {
    const [y, z] = [wakePoint[3 * k + 1], wakePoint[3 * k + 2]];
    const dy = wakeEnd[3 * k + 1] - wakeStart[3 * k + 1];
    const dz = wakeEnd[3 * k + 2] - wakeStart[3 * k + 2];
    const width = Math.hypot(dy, dz);
    for (let j = 0; j < strips; j++) {
      const core = cores[surfaceOfStrip[k]][surfaceOfStrip[j]] ** 2;
      const ay = y - wakeStart[3 * j + 1];
      const az = z - wakeStart[3 * j + 2];
      const by = y - wakeEnd[3 * j + 1];
      const bz = z - wakeEnd[3 * j + 2];
      const a = 1 / (ay * ay + az * az + core);
      const b = 1 / (by * by + bz * bz + core);
      // (-dz, dy) is normal to the strip.
      wash[k * strips + j] = ((by * b - ay * a) * dy - (az * a - bz * b) * dz) / (2 * Math.PI * width);
    }
  }
  return wash;
}

/** Does b start where a ends, seen from the front? */
function isTipToRoot(a: LiftingSurface, b: LiftingSurface): boolean {
  const [, tipY, tipZ] = a.sections[a.sections.length - 1].leadingEdge;
  const [, rootY, rootZ] = b.sections[0].leadingEdge;
  return Math.hypot(tipY - rootY, tipZ - rootZ) < 1e-9;
}
