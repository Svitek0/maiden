import { AIR_DENSITY, AIR_VISCOSITY } from './air.ts';
import type { AirfoilId } from './airfoils.ts';
import type { Airplane, LiftingSurface } from './airplane.ts';
import { bodyToGeometry, geometryToBody } from './axes.ts';
import type { Design } from './design.ts';
import { toAirplane } from './designModel.ts';
import { type FullPolar, fullPolar, readFullPolar, type SectionPoint } from './fullPolar.ts';
import { factorize, invert, multiply } from './lu.ts';
import { thinAirfoil } from './meanLine.ts';
import { buildMesh, type Mesh } from './mesh.ts';
import type { Loads } from './rigidBody.ts';
import { cross, unit, type Vec3 } from './vec3.ts';
import { type Deflections, influence, washFarBehind } from './vlm.ts';

// Strip model for flight. Every strip is one horseshoe vortex and reads its lift from a polar at
// its own angle of attack, so it can stall on its own. The equations are in docs/notes.md.

/** Strips on one half of the wing and of the tail, and on the fin. */
const STRIPS = { wing: 14, tail: 5, fin: 5 };

/** Share of the lift of a deflected control that also raises the highest lift. Measured, see notes. */
const LIFTS_STALL = 0.4;
/** Drag of a deflected control: this times the deflection squared [1/rad^2]. Measured, see notes. */
const CONTROL_DRAG = 0.2;
/**
 * The flow does not separate and attach again within less than about half a chord along the span.
 * Without this the strips of a stalled wing settle in a saw: every other one stalled.
 */
const MIXING_LENGTH = 0.5;
/** Deflection at which a control has lost half of its effect [rad]. Measured, see notes. */
const HALF_EFFECT = (46.5 * Math.PI) / 180;

export interface StripModel {
  mesh: Mesh;
  reference: Airplane['reference'];
  count: number;
  polars: FullPolar[];
  /** Unit vectors of every strip: along the span, across it, and along the chord to the back. */
  span: Float64Array;
  normal: Float64Array;
  chordwise: Float64Array;
  /** Width seen from behind. */
  width: Float64Array;
  /** Velocity across every strip from a unit circulation of each one, at the control points. */
  downwash: Float64Array;
  /** All three parts of the velocity at the vortices, packed [x, y, z][strip][cause]. */
  atVortices: Float64Array;
  /** Circulation of every strip that makes a unit of downwash at each one. */
  fromDownwash: Float64Array;
  /** Weights of the neighbours in the angle that decides about the stall. Every row sums to 1. */
  mixing: Float64Array;
  /** Part of every strip that each control moves, negative where it goes the other way. */
  controls: { name: string; coverage: Float64Array }[];
  /** Turn of the zero lift line and moment per unit deflection, for every strip. */
  controlTurn: Float64Array;
  controlMoment: Float64Array;
}

/** `airfoils: 'mean-line'` takes the lift of a thin airfoil until close to the stall, for comparison with the VLM. */
export function createStripModel(design: Design, { airfoils = 'polar' }: { airfoils?: 'polar' | 'mean-line' } = {}): StripModel {
  const airplane = toAirplane(design);
  const { wing, tail, fin } = design;
  const parts = [
    { part: wing, strips: STRIPS.wing, isInWake: airfoils === 'mean-line' },
    { part: tail, strips: STRIPS.tail, isInWake: true },
    { part: fin, strips: STRIPS.fin, isInWake: true },
  ].flatMap(({ part, ...rest }) => (part ? [{ airfoil: part.airfoil as AirfoilId, ...rest }] : []));
  // The polars know about camber, so the strips themselves have only their incidence.
  const flat = airplane.surfaces.map(
    (surface): LiftingSurface => ({
      ...surface,
      sections: surface.sections.map(({ leadingEdge, chord, incidence }) => ({ leadingEdge, chord, incidence })),
    }),
  );
  const mesh = buildMesh(
    { surfaces: flat, reference: airplane.reference },
    { spanwise: parts.map(({ strips }) => strips), chordwise: 1 },
  );
  const { count, surfaceOfStrip, wakeStart, wakeEnd, normal, controlPoint } = mesh;

  const span = new Float64Array(3 * count);
  const chordwise = new Float64Array(3 * count);
  const width = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    const across: Vec3 = [0, wakeEnd[3 * k + 1] - wakeStart[3 * k + 1], wakeEnd[3 * k + 2] - wakeStart[3 * k + 2]];
    width[k] = Math.hypot(...across);
    const along = unit(across);
    span.set(along, 3 * k);
    chordwise.set(cross(along, [normal[3 * k], normal[3 * k + 1], normal[3 * k + 2]]), 3 * k);
  }

  const atControlPoints = influence(mesh, controlPoint);
  const downwash = new Float64Array(count * count);
  for (let k = 0; k < count; k++) {
    for (let j = 0; j < count; j++) {
      const at = 3 * (k * count + j);
      downwash[k * count + j] =
        atControlPoints[at] * normal[3 * k] +
        atControlPoints[at + 1] * normal[3 * k + 1] +
        atControlPoints[at + 2] * normal[3 * k + 2];
    }
  }

  // The mesh has the turn of the zero lift line built in. Here the coverage is needed alone.
  const flaps = airplane.surfaces.map(({ controls }) =>
    controls?.length ? thinAirfoil({ x: [0, controls[0].hinge, 1], z: [0, 0, controls[0].hinge - 1] }) : null,
  );
  const perStrip = (read: (surface: number) => number) => Float64Array.from(surfaceOfStrip, read);
  const controlTurn = perStrip((surface) => -(flaps[surface]?.zeroLiftAngle ?? 0));
  return {
    mesh,
    reference: airplane.reference,
    count,
    polars: parts.map(({ airfoil, isInWake }, surface) =>
      fullPolar({ airfoil, isInWake, aspectRatio: aspectRatio(airplane.surfaces[surface]) }),
    ),
    span,
    normal,
    chordwise,
    width,
    downwash,
    atVortices: washAtVortices(mesh, airplane.surfaces),
    fromDownwash: invert(factorize(downwash.slice(), count)),
    mixing: mixingWeights(mesh, width),
    controls: [...mesh.controls].map(([name, turn]) => ({
      name,
      coverage: turn.map((value, k) => (value === 0 ? 0 : value / controlTurn[k])),
    })),
    controlTurn,
    controlMoment: perStrip((surface) => flaps[surface]?.moment ?? 0),
  };
}

function mixingWeights({ count, controlPoint, chordOfStrip, surfaceOfStrip }: Mesh, width: Float64Array): Float64Array {
  const weights = new Float64Array(count * count);
  for (let k = 0; k < count; k++) {
    const row = weights.subarray(k * count, (k + 1) * count);
    for (let j = 0; j < count; j++) {
      if (surfaceOfStrip[j] !== surfaceOfStrip[k]) continue;
      const distance = Math.hypot(
        controlPoint[3 * j + 1] - controlPoint[3 * k + 1],
        controlPoint[3 * j + 2] - controlPoint[3 * k + 2],
      );
      row[j] = width[j] * Math.exp(-((distance / (MIXING_LENGTH * chordOfStrip[k])) ** 2) / 2);
    }
    const sum = row.reduce((total, weight) => total + weight, 0);
    for (let j = 0; j < count; j++) row[j] = row[j] / sum;
  }
  return weights;
}

/**
 * Velocity at the vortices, which tilts the lift back and so makes induced drag. One vortex along
 * the chord is too coarse for the wash that a swept wing makes on itself. Munk showed that the
 * drag stays the same when strips move along the flight, so the part across a strip is half of
 * the wash far behind, where the sweep no longer matters.
 */
function washAtVortices(mesh: Mesh, surfaces: readonly LiftingSurface[]): Float64Array {
  const { count, forcePoint, wakeStart, wakeEnd } = mesh;
  const wash = influence(mesh, forcePoint);
  const farWash = washFarBehind(mesh, surfaces);
  for (let k = 0; k < count; k++) {
    const [, y, z] = unit([0, wakeEnd[3 * k + 1] - wakeStart[3 * k + 1], wakeEnd[3 * k + 2] - wakeStart[3 * k + 2]]);
    for (let j = 0; j < count; j++) {
      const at = 3 * (k * count + j);
      const change = farWash[k * count + j] / 2 - (wash[at + 2] * y - wash[at + 1] * z);
      wash[at + 1] -= change * z;
      wash[at + 2] += change * y;
    }
  }
  return wash.map((_, i) => wash[3 * (i % count ** 2) + Math.floor(i / count ** 2)]);
}

function aspectRatio({ sections, mirrored }: LiftingSurface): number {
  const [root, tip] = [sections[0], sections[sections.length - 1]];
  const length = Math.hypot(tip.leadingEdge[1] - root.leadingEdge[1], tip.leadingEdge[2] - root.leadingEdge[2]);
  // A fin on a fuselage counts once. A mirrored pair on the wing tips are two separate fins.
  const isPair = mirrored && Math.abs(root.leadingEdge[1]) > 1e-9;
  return ((mirrored && !isPair ? 2 : 1) * length) / ((root.chord + tip.chord) / 2);
}

/** How the airplane moves through the air, body axes. */
export interface StripFlow {
  velocity: Vec3;
  rates: Vec3;
  centerOfGravity: Vec3;
  deflections: Deflections;
  gust?: Gust;
  /** Extra incidence of every strip, because the airplane was not built straight [rad]. */
  warp?: Float64Array;
}

/** Air that moves by itself, geometry axes. Over one airplane it changes along straight lines. */
export interface Gust {
  /** At the CG [m/s]. */
  center: Vec3;
  /** Change per meter to the back and to the right [1/s]. */
  perX: Vec3;
  perY: Vec3;
}

const CALM: Gust = { center: [0, 0, 0], perX: [0, 0, 0], perY: [0, 0, 0] };

/** What the last evaluation found. Reused, so nothing is allocated during flight. */
export interface StripResult {
  /** Circulation that every strip would settle on if the rest stayed as it is. */
  target: Float64Array;
  /** Speed of the air in the plane of every strip. */
  speed: Float64Array;
  /** Angle of attack of the airfoil itself, without the wash of the rest. */
  alpha: Float64Array;
  /** Turn of the zero lift line by the controls. */
  turn: Float64Array;
  /** 0 attached, 1 fully stalled. */
  stall: Float64Array;
  /**
   * Room for the values on the way. All threads of a browser take new arrays from one place and
   * wait for each other there, which made eight of them as slow as three.
   */
  scratch: Record<'missing' | 'own' | 'average' | 'wash' | 'washAtVortex' | 'deflection', Float64Array>;
}

export const createStripResult = ({ count }: StripModel): StripResult => ({
  target: new Float64Array(count),
  speed: new Float64Array(count),
  alpha: new Float64Array(count),
  turn: new Float64Array(count),
  stall: new Float64Array(count),
  scratch: {
    missing: new Float64Array(count),
    own: new Float64Array(count),
    average: new Float64Array(count),
    wash: new Float64Array(count),
    washAtVortex: new Float64Array(3 * count),
    deflection: new Float64Array(count),
  },
});

const point: SectionPoint = { cl: 0, cd: 0, cm: 0, attached: 1 };

/** Forces and moments with the given circulation, and where the circulation wants to go. */
export function evaluateStrips(model: StripModel, circulation: Float64Array, flow: StripFlow, result: StripResult): Loads {
  const { count, mesh, polars, span, normal, chordwise, width, downwash, atVortices, controls, mixing } = model;
  const { controlPoint, forcePoint, vortexStart, vortexEnd, chordOfStrip, surfaceOfStrip } = mesh;
  const { target, speed, alpha, turn, stall } = result;
  const [cx, cy, cz] = flow.centerOfGravity;
  const [vx, vy, vz] = bodyToGeometry(flow.velocity);
  const [ox, oy, oz] = bodyToGeometry(flow.rates);
  const { center, perX, perY } = flow.gust ?? CALM;
  // Air that would blow past the CG of an airplane that does not turn.
  const [ux, uy, uz] = [center[0] - vx, center[1] - vy, center[2] - vz];
  const { missing, own, average, wash, washAtVortex, deflection } = result.scratch;
  multiply(downwash, circulation, wash);
  multiply(atVortices, circulation, washAtVortex);
  deflection.fill(0);
  for (const { name, coverage } of controls) {
    const angle = flow.deflections[name] ?? 0;
    if (angle !== 0) for (let k = 0; k < count; k++) deflection[k] += coverage[k] * angle;
  }

  for (let k = 0; k < count; k++) {
    const at = 3 * k;
    // Air at the control point. The airplane moves through it, so it comes the opposite way.
    const x = controlPoint[at] - cx;
    const y = controlPoint[at + 1] - cy;
    const z = controlPoint[at + 2] - cz;
    const u = ux - (oy * z - oz * y) + perX[0] * x + perY[0] * y;
    const v = uy - (oz * x - ox * z) + perX[1] * x + perY[1] * y;
    const w = uz - (ox * y - oy * x) + perX[2] * x + perY[2] * y;
    const along = u * chordwise[at] + v * chordwise[at + 1] + w * chordwise[at + 2];
    let across = u * normal[at] + v * normal[at + 1] + w * normal[at + 2] + wash[k];
    // Without the part made by its own bound vortex this is the angle the airfoil alone would have.
    across += circulation[k] / (Math.PI * chordOfStrip[k]);
    speed[k] = Math.sqrt(along * along + across * across);
    alpha[k] = Math.atan2(across, along) + (flow.warp ? flow.warp[k] : 0);

    const part = Math.abs(deflection[k] / HALF_EFFECT);
    turn[k] = (model.controlTurn[k] * deflection[k]) / (1 + part * Math.sqrt(part));
    own[k] = alpha[k] + (1 - LIFTS_STALL) * turn[k];
  }
  multiply(mixing, own, average);

  let fx = 0;
  let fy = 0;
  let fz = 0;
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let k = 0; k < count; k++) {
    const at = 3 * k;
    const chord = chordOfStrip[k];

    // Differences between neighbours follow ideal flow, the common part follows the polar.
    // Backwards an average of angles makes no sense, so there every strip is on its own.
    const share = Math.min(1, Math.max(0, 2 * Math.cos(own[k])));
    const mean = own[k] + share * (average[k] - own[k]);
    readFullPolar(polars[surfaceOfStrip[k]], mean, Math.max(1, (speed[k] * chord) / AIR_VISCOSITY), point);
    const { attached } = point;
    const cl =
      point.cl + 2 * Math.PI * ((own[k] - mean) * Math.cos(mean) ** 2 + LIFTS_STALL * turn[k] * attached);
    // An airfoil that turns feels like a cambered one (thin airfoil theory).
    const spin = ox * span[at] + oy * span[at + 1] + oz * span[at + 2];
    const flap = turn[k] === 0 ? 0 : (model.controlMoment[k] * turn[k]) / model.controlTurn[k];
    const cm = point.cm + attached * (flap - (Math.PI * spin * chord) / (8 * Math.max(speed[k], 0.1)));
    stall[k] = 1 - attached;
    missing[k] = -((speed[k] * chord * cl) / 2 - circulation[k]) / (Math.PI * chord);

    // Air at the bound vortex, which decides where the force points.
    const x = forcePoint[at] - cx;
    const y = forcePoint[at + 1] - cy;
    const z = forcePoint[at + 2] - cz;
    let u = ux - (oy * z - oz * y) + perX[0] * x + perY[0] * y + washAtVortex[k];
    let v = uy - (oz * x - ox * z) + perX[1] * x + perY[1] * y + washAtVortex[count + k];
    let w = uz - (ox * y - oy * x) + perX[2] * x + perY[2] * y + washAtVortex[2 * count + k];

    // Kutta-Joukowski: density * circulation * (velocity x vortex).
    const lx = vortexEnd[at] - vortexStart[at];
    const ly = vortexEnd[at + 1] - vortexStart[at + 1];
    const lz = vortexEnd[at + 2] - vortexStart[at + 2];
    const lift = AIR_DENSITY * circulation[k];
    let px = lift * (v * lz - w * ly);
    let py = lift * (w * lx - u * lz);
    let pz = lift * (u * ly - v * lx);

    // Drag of the airfoil, along the air in the plane of the strip.
    const slip = u * span[at] + v * span[at + 1] + w * span[at + 2];
    u -= slip * span[at];
    v -= slip * span[at + 1];
    w -= slip * span[at + 2];
    const area = (AIR_DENSITY / 2) * chord * width[k];
    const friction = area * Math.sqrt(u * u + v * v + w * w) * (point.cd + CONTROL_DRAG * deflection[k] ** 2);
    px += friction * u;
    py += friction * v;
    pz += friction * w;

    fx += px;
    fy += py;
    fz += pz;
    const twist = area * speed[k] ** 2 * chord * cm;
    mx += y * pz - z * py + twist * span[at];
    my += z * px - x * pz + twist * span[at + 1];
    mz += x * py - y * px + twist * span[at + 2];
  }

  // Newton's method with the matrix of the attached flow: exact there, and still stable past it.
  multiply(model.fromDownwash, missing, target);
  for (let k = 0; k < count; k++) target[k] += circulation[k];
  return { force: geometryToBody([fx, fy, fz]), moment: geometryToBody([mx, my, mz]) };
}

/** Circulation after the flow has settled in a flight that does not change. */
export function settle(model: StripModel, flow: StripFlow, result: StripResult, start?: Float64Array): { circulation: Float64Array; loads: Loads } {
  const circulation = start ? start.slice() : new Float64Array(model.count);
  let loads = evaluateStrips(model, circulation, flow, result);
  for (let step = 0; step < 200; step++) {
    let change = 0;
    for (let k = 0; k < model.count; k++) {
      const error = result.target[k] - circulation[k];
      circulation[k] += (step < 20 ? 1 : 0.3) * error; // a stalled wing needs smaller steps
      change = Math.max(change, Math.abs(error));
    }
    loads = evaluateStrips(model, circulation, flow, result);
    if (change < 1e-9) break;
  }
  return { circulation, loads };
}
