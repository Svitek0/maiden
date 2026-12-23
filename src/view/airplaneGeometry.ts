import { BufferGeometry, Float32BufferAttribute } from 'three';
import { type Contour, contourOf } from '../core/airfoils.ts';
import type { ControlSurface, LiftingSurface, Section } from '../core/airplane.ts';
import type { Design, FuselageDesign } from '../core/design.ts';
import { fuselageSize, toAirplane } from '../core/designModel.ts';
import { add, lerp, sub, unit, type Vec3 } from '../core/vec3.ts';
import type { Deflections } from '../core/vlm.ts';

// Shapes for the 3D view, in the geometry axes of the core: x aft, y right, z up.

export interface SurfaceShape {
  /** One for each part of the span that moves on its own. */
  skins: BufferGeometry[];
  /** Outline and hinge lines, pairs of points. */
  lines: BufferGeometry;
}

export function surfaceShapes(design: Design, deflections: Deflections = {}): SurfaceShape[] {
  const airfoils = [design.wing, design.tail, design.fin].flatMap((part) => (part ? [part.airfoil] : []));
  return toAirplane(design).surfaces.flatMap((surface, i) => {
    const contour = contourOf(airfoils[i]);
    const right = halfShape(surface, contour, 1, deflections);
    return surface.mirrored ? [right, halfShape(surface, contour, -1, deflections)] : [right];
  });
}

/** Part of the span with the same deflection. t runs from the root to the tip. */
interface Piece {
  from: number;
  to: number;
  hinge: number;
  /** Trailing edge down is positive. */
  deflection: number;
}

/** One half between the root and the tip. `side` is -1 for the mirror image on the left. */
function halfShape(
  { sections, controls = [] }: LiftingSurface,
  contour: Contour,
  side: 1 | -1,
  deflections: Deflections,
): SurfaceShape {
  // Surfaces are straight, sections in between only help the solver.
  const [root, tip] = [sections[0], sections[sections.length - 1]];
  const [, dy, dz] = sub(tip.leadingEdge, root.leadingEdge);
  const [, ry, rz] = unit([0, dy, dz]);
  const thick: Vec3 = [0, -rz, ry];
  /** Where a point of the airfoil lies. */
  const at = (t: number, x: number, z: number, piece?: Piece): Vec3 => {
    const [bentX, bentZ] = piece ? turn(x, z, piece, contour) : [x, z];
    const [px, py, pz] = lerp(onSection(root, thick, bentX, bentZ), onSection(tip, thick, bentX, bentZ), t);
    return [px, side * py, pz];
  };
  const last = contour.x.length - 1;
  // Once around the airfoil: over the top to the leading edge and back along the bottom.
  const loop = [
    ...contour.x.map((_, i): [number, number] => [contour.x[last - i], contour.upper[last - i]]),
    ...contour.x.slice(1).map((x, i): [number, number] => [x, contour.lower[i + 1]]),
  ];

  const lines: Vec3[] = [];
  for (const t of [0, 1]) for (let i = 1; i < loop.length; i++) lines.push(at(t, ...loop[i - 1]), at(t, ...loop[i]));
  lines.push(at(0, ...loop[last]), at(1, ...loop[last])); // leading edge

  const pieces = piecesOf(controls, side, deflections);
  const skins = pieces.map((piece) => {
    const [inner, outer] = [piece.from, piece.to].map((t) => loop.map(([x, z]) => at(t, x, z, piece)));
    lines.push(inner[0], outer[0]); // trailing edge
    return loft(inner, outer);
  });
  for (const piece of pieces) {
    if (piece.hinge < 1) lines.push(...outline(piece, contour, (t, x, z) => at(t, x, z, piece)));
  }
  return { skins, lines: geometry(lines) };
}

/**
 * Cuts the half where the control starts and ends. Every surface has at most one moving part.
 * On a flying wing the elevator and the aileron are the same part, so their deflections add up.
 */
function piecesOf(controls: readonly ControlSurface[], side: 1 | -1, deflections: Deflections): Piece[] {
  const fixed = (from: number, to: number): Piece => ({ from, to, hinge: 1, deflection: 0 });
  if (controls.length === 0) return [fixed(0, 1)];
  const [{ hinge, from, to }] = controls;
  const deflection = controls.reduce(
    (sum, { name, opposite }) => sum + (deflections[name] ?? 0) * (opposite && side === 1 ? -1 : 1),
    0,
  );
  return [fixed(0, from), { from, to, hinge, deflection }, fixed(to, 1)].filter((piece) => piece.to > piece.from);
}

/** Turns a point behind the hinge about the middle of the airfoil there. */
function turn(x: number, z: number, { hinge, deflection }: Piece, contour: Contour): [x: number, z: number] {
  if (x <= hinge || deflection === 0) return [x, z];
  const middle = (heightAt(contour.x, contour.upper, hinge) + heightAt(contour.x, contour.lower, hinge)) / 2;
  const [dx, dz, cos, sin] = [x - hinge, z - middle, Math.cos(deflection), Math.sin(deflection)];
  return [hinge + dx * cos + dz * sin, middle - dx * sin + dz * cos];
}

function onSection({ leadingEdge, chord, incidence }: Section, thick: Vec3, x: number, z: number): Vec3 {
  // Positive incidence lifts the nose, so the points behind the leading edge go down.
  const along = chord * (x * Math.cos(incidence) + z * Math.sin(incidence));
  const across = chord * (z * Math.cos(incidence) - x * Math.sin(incidence));
  return add(leadingEdge, [along, across * thick[1], across * thick[2]]);
}

/** Hinge line and both ends of the moving part, on the top and on the bottom. */
function outline({ hinge, from, to }: Piece, contour: Contour, at: (t: number, x: number, z: number) => Vec3): Vec3[] {
  const points: Vec3[] = [];
  for (const side of [contour.upper, contour.lower]) {
    const z = heightAt(contour.x, side, hinge);
    points.push(at(from, hinge, z), at(to, hinge, z));
    for (const end of [from, to]) points.push(at(end, hinge, z), at(end, 1, side[side.length - 1]));
  }
  return points;
}

function heightAt(x: readonly number[], z: readonly number[], position: number): number {
  let i = 1;
  while (i < x.length - 1 && x[i] < position) i++;
  return z[i - 1] + ((z[i] - z[i - 1]) * (position - x[i - 1])) / (x[i] - x[i - 1]);
}

/** Skin between two loops with the same number of points, closed by a cap at each end. */
function loft(a: Vec3[], b: Vec3[]): BufferGeometry {
  const count = a.length;
  const index: number[] = [];
  for (let i = 0; i + 1 < count; i++) index.push(i, i + 1, count + i, i + 1, count + i + 1, count + i);
  // The caps get their own copies of the points. Shared ones would round off the edge.
  for (const start of [2 * count, 3 * count]) {
    for (let i = 0; i + 1 < count / 2; i++) {
      const [top, nextTop, bottom, nextBottom] = [i, i + 1, count - 1 - i, count - 2 - i].map((k) => start + k);
      index.push(top, nextTop, bottom, nextTop, nextBottom, bottom);
    }
  }
  const result = geometry([...a, ...b, ...a, ...b]);
  result.setIndex(index);
  result.computeVertexNormals();
  return result;
}

const FUSELAGE_STATIONS = 32;
const FUSELAGE_SIDES = 24;

export function fuselageShape({ x, z, length, width, height }: FuselageDesign): BufferGeometry {
  const points: Vec3[] = [];
  const index: number[] = [];
  for (let i = 0; i <= FUSELAGE_STATIONS; i++) {
    const t = i / FUSELAGE_STATIONS;
    for (let k = 0; k < FUSELAGE_SIDES; k++) {
      // Exponent below 1 squares the ellipse a little, like a built-up fuselage.
      const angle = (2 * Math.PI * k) / FUSELAGE_SIDES;
      const [c, s] = [Math.cos(angle), Math.sin(angle)].map((v) => Math.sign(v) * Math.abs(v) ** 0.7);
      points.push([x + t * length, (c * width * fuselageSize(t)) / 2, z + (s * height * fuselageSize(t)) / 2]);
      if (i === FUSELAGE_STATIONS) continue;
      const [a, b] = [i * FUSELAGE_SIDES + k, i * FUSELAGE_SIDES + ((k + 1) % FUSELAGE_SIDES)];
      index.push(a, a + FUSELAGE_SIDES, b, b, a + FUSELAGE_SIDES, b + FUSELAGE_SIDES);
    }
  }
  const result = geometry(points);
  result.setIndex(index);
  result.computeVertexNormals();
  return result;
}

function geometry(points: readonly Vec3[]): BufferGeometry {
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points.flat(), 3));
}
