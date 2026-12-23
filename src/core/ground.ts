import { GRAVITY } from './air.ts';
import type { Section } from './airplane.ts';
import { bodyToGeometry, geometryToBody } from './axes.ts';
import type { Design, FuselageDesign, PartDesign } from './design.ts';
import { toAirplane, wingTip } from './designModel.ts';
import { type Quaternion, unrotate } from './quaternion.ts';
import type { Loads } from './rigidBody.ts';
import { add, cross, dot, norm, scale, sub, type Vec3 } from './vec3.ts';

// Landing on the belly in grass. The airplane touches the flat ground with a handful of points.
// In each of them the grass pushes back like a spring with a damper and rubs:
//
//   N = k d + c d'                          d is the depth, d' the speed into the ground, N >= 0
//   F = -c v / sqrt(1 + (c v / (mu N))^2)   v is the speed along the ground
//
// Fast sliding gives F = mu N, Coulomb's law. Slow sliding gives F = c v, so the force does not
// jump when the motion stops or turns around, and nothing shakes. Both parts only take energy away.
//
// Damping. A push far from the CG also turns the airplane, so the point gives way as if only a part
// of the mass was behind it: 1/m' = 1/m + y^2/Ixx + x^2/Iyy. At a wing tip m' is about m/15.
// With c = 2 zeta sqrt(k m') every point on its own has the damping ratio zeta.
//
// Stability. The midpoint method follows a damper only while (c/m') dt < 2, added up over the points
// that touch at the same time. The inertia is not known here, so m' is estimated from the shortest
// radius of gyration a real airplane has. The estimate is low, which means less damping and more
// margin. With all points in the ground at once the templates have 0.6 to 0.9 at 480 steps a second.

/** A point of the airplane that can touch the ground, geometry axes [m]. */
export interface ContactPoint {
  name: string;
  position: Vec3;
}

export interface GroundContact {
  /** Body axes, moment about the CG. */
  loads: Loads;
  touching: boolean;
  /** Fastest speed into the ground among the points that touch it [m/s]. */
  impact: number;
}

export interface Motion {
  /** Of the CG, earth axes: north, east, down. The ground is at down = 0. */
  position: Vec3;
  /** Body axes. */
  velocity: Vec3;
  rates: Vec3;
  attitude: Quaternion;
}

/** Foam or film sliding on short grass. An estimate, wet grass has less. */
const FRICTION = 0.45;
/** How deep the airplane sinks at rest when three points carry it evenly [m]. */
const SINK = 0.007;
/** Of one point on its own. 1 would not swing at all. */
const DAMPING_RATIO = 0.7;
/** The damper grows in over this depth [m], as more and more grass bends. Without it the force would jump. */
const DAMPER_DEPTH = 0.003;
/**
 * Shortest radius of gyration, as a fraction of the distance from the CG to the farthest point.
 * The templates have 0.25 to 0.35 across and about 0.4 along. An even wing with a share f of the
 * whole mass gives sqrt(f / 3), so 0.2 is right for a wing with 12 % of the mass.
 */
const SHORTEST_GYRATION = 0.2;

/** Forces of the ground on the airplane. */
export function groundContact(points: readonly ContactPoint[], center: Vec3, mass: number, motion: Motion): GroundContact {
  const { position, velocity, rates, attitude } = motion;
  const down = unrotate(attitude, [0, 0, 1]);
  const along = bodyToGeometry(down);
  const height = -position[2] + dot(along, center);
  const depthOf = (point: ContactPoint) => dot(along, point.position) - height;

  let force: Vec3 = [0, 0, 0];
  let moment: Vec3 = [0, 0, 0];
  let impact = 0;
  // Almost always the airplane is in the air and this is all that happens.
  if (!points.some((point) => depthOf(point) > 0)) return { loads: { force, moment }, touching: false, impact };

  let [reachX, reachY] = [1e-9, 1e-9]; // not zero, so a single point under the CG is fine too
  for (const { position: [x, y] } of points) {
    reachX = Math.max(reachX, Math.abs(x - center[0]));
    reachY = Math.max(reachY, Math.abs(y - center[1]));
  }
  const stiffness = (mass * GRAVITY) / (3 * SINK);

  for (const point of points) {
    const depth = depthOf(point);
    if (depth <= 0) continue;
    const arm = geometryToBody(sub(point.position, center));
    const share = 1 / (1 + ((arm[0] / reachX) ** 2 + (arm[1] / reachY) ** 2) / SHORTEST_GYRATION ** 2); // m'/m
    const damping = 2 * DAMPING_RATIO * Math.sqrt(stiffness * share * mass) * Math.min(1, depth / DAMPER_DEPTH);

    const speed = add(velocity, cross(rates, arm));
    const inward = dot(speed, down);
    impact = Math.max(impact, inward);
    // Grass pushes but does not hold.
    const normal = Math.max(0, stiffness * depth + damping * inward);
    if (normal === 0) continue;
    const slide = sub(speed, scale(down, inward));
    const rubbing = damping / Math.hypot(1, (damping * norm(slide)) / (FRICTION * normal));
    const push = add(scale(down, -normal), scale(slide, -rubbing));
    force = add(force, push);
    moment = add(moment, cross(arm, push));
  }
  return { loads: { force, moment }, touching: true, impact };
}

/** The corners that stick out. The airplane between them never reaches much lower than they do. */
export function contactPoints(design: Design): ContactPoint[] {
  const { fuselage, parts, wing } = design;
  const points = fuselagePoints(fuselage);

  toAirplane(design).surfaces.forEach(({ name, sections, mirrored }, index) => {
    const put = (place: string, [x, y, z]: Vec3) => {
      if (mirrored && y > 0) {
        points.push({ name: `${name}, left ${place}`, position: [x, -y, z] });
        points.push({ name: `${name}, right ${place}`, position: [x, y, z] });
      } else points.push({ name: `${name}, ${place}`, position: [x, y, z] });
    };
    const [root, tip] = [sections[0], sections[sections.length - 1]];
    // The tail and the fin are small, the back corner is enough: it is the farthest one from the CG.
    if (index === 0) put('tip front', tip.leadingEdge);
    put('tip back', trailingEdge(tip));
    // The root matters only when it hangs below what it is fixed to: the fuselage or the wing tip.
    for (const [place, point] of [['root front', root.leadingEdge], ['root back', trailingEdge(root)]] as const) {
      const [x, y, z] = point;
      const bottom = y > 0 ? wingTip(wing)[2] : fuselage.z - halfHeight(fuselage, x);
      if (z < bottom - 1e-9) put(place, point);
    }
  });
  for (const part of parts) if (part.kind === 'motor') points.push(...motorPoint(part, fuselage));
  return points;
}

/** Positive incidence lifts the nose, so the trailing edge goes down. */
const trailingEdge = ({ leadingEdge: [x, y, z], chord, incidence }: Section): Vec3 => [
  x + chord * Math.cos(incidence),
  y,
  z - chord * Math.sin(incidence),
];

/** Half the height of the fuselage. The same slim tail as the one on the screen (view/airplaneGeometry.ts). */
function halfHeight({ x: nose, length, height }: FuselageDesign, x: number): number {
  const t = Math.min(1, (x - nose) / length);
  return (height / 2) * (1 - 0.72 * Math.max(0, (t - 0.45) / 0.55) ** 1.3);
}

function fuselagePoints(fuselage: FuselageDesign): ContactPoint[] {
  const { x: nose, z, length, width } = fuselage;
  const at = (t: number, y: number, side: 1 | -1): Vec3 => {
    const x = nose + t * length;
    return [x, y, z + side * halfHeight(fuselage, x)];
  };
  // The belly and the top are nearly flat, so they carry at their edges and the airplane can stand on them.
  // From the middle to the end the belly rises almost in a straight line.
  const edge = 0.4 * width;
  return [
    { name: 'Nose', position: [nose, 0, z] },
    { name: 'Belly, front left', position: at(0.12, -edge, -1) },
    { name: 'Belly, front right', position: at(0.12, edge, -1) },
    { name: 'Belly, middle left', position: at(0.45, -edge, -1) },
    { name: 'Belly, middle right', position: at(0.45, edge, -1) },
    { name: 'Belly, back', position: at(1, 0, -1) },
    { name: 'Top, left', position: at(0.12, -edge, 1) },
    { name: 'Top, right', position: at(0.12, edge, 1) },
  ];
}

/** The end of the motor that sticks out of the fuselage. No point when it is inside. */
function motorPoint({ name, position: [x, y, z], size }: PartDesign, fuselage: FuselageDesign): ContactPoint[] {
  const [halfX, halfZ] = [size[0] / 2, size[2] / 2];
  const half = halfHeight(fuselage, x);
  const isAhead = x - halfX < fuselage.x;
  const isBehind = x + halfX > fuselage.x + fuselage.length;
  const isBelow = z - halfZ < fuselage.z - half;
  const isAbove = z + halfZ > fuselage.z + half;
  if (!(isAhead || isBehind || isBelow || isAbove || Math.abs(y) > fuselage.width / 2)) return [];
  const end = isAhead ? x - halfX : isBehind ? x + halfX : x;
  return [{ name, position: [end, y, isAbove && !isBelow ? z + halfZ : z - halfZ] }];
}
