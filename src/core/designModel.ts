import { type AirfoilId, contourOf, meanLineOf } from './airfoils.ts';
import type { Airplane, ControlSurface, LiftingSurface, Section } from './airplane.ts';
import type { Design, FinDesign, TailDesign, WingDesign } from './design.ts';
import type { Component } from './mass.ts';
import { lerp, type Vec3 } from './vec3.ts';

// Turns a design into what the solver and the mass calculation need.

const ORIGIN: Vec3 = [0, 0, 0];
/** Names of the surfaces. */
export const WING = 'Wing';
export const TAIL = 'Horizontal tail';
export const FIN = 'Vertical tail';

/** A surface of the design with its airfoil and mass, which the solver does not need. */
export interface DesignSurface {
  surface: LiftingSurface;
  airfoil: AirfoilId;
  arealDensity: number;
}

export function designSurfaces({ wing, tail, fin }: Design): DesignSurface[] {
  const surfaces = [wingSurface(wing, tail === null)];
  if (tail) surfaces.push(tailSurface(tail));
  if (fin) surfaces.push(finSurface(fin, wing));
  return surfaces;
}

function wingSurface(wing: WingDesign, isTailless: boolean): DesignSurface {
  const controls: ControlSurface[] = [];
  if (wing.aileron) {
    controls.push({ name: 'aileron', ...wing.aileron, opposite: true });
    if (isTailless) controls.push({ name: 'elevator', ...wing.aileron });
  }
  return build(WING, wing, ORIGIN, wingTip(wing), [wing.incidence, wing.incidence + wing.twist], true, controls);
}

/** Leading edge of the right wing tip. */
export const wingTip = ({ span, sweep, dihedral }: WingDesign): Vec3 => {
  const y = span / 2;
  return [y * Math.tan(sweep), y, y * Math.tan(dihedral)];
};

function tailSurface(tail: TailDesign): DesignSurface {
  const { x, z, span, sweep, incidence, hinge } = tail;
  const tip: Vec3 = [x + (span / 2) * Math.tan(sweep), span / 2, z];
  const elevator = { name: 'elevator', hinge, from: 0, to: 1 };
  return build(TAIL, tail, [x, 0, z], tip, [incidence, incidence], true, [elevator]);
}

function finSurface(fin: FinDesign, wing: WingDesign): DesignSurface {
  const { place, height, sweep, hinge } = fin;
  const base = place === 'wingtips' ? wingTip(wing) : ORIGIN;
  const root: Vec3 = [base[0] + fin.x, base[1], base[2] + fin.z];
  const tip: Vec3 = [root[0] + height * Math.tan(sweep), root[1], root[2] + height];
  // A mirrored pair would turn its rudders against each other, see docs/notes.md.
  const controls = place === 'wingtips' ? [] : [{ name: 'rudder', hinge, from: 0, to: 1 }];
  return build(FIN, fin, root, tip, [0, 0], place === 'wingtips', controls);
}

function build(
  name: string,
  { rootChord, tipChord, airfoil, arealDensity }: WingDesign | TailDesign | FinDesign,
  root: Vec3,
  tip: Vec3,
  [rootIncidence, tipIncidence]: [number, number],
  mirrored: boolean,
  controls: ControlSurface[],
): DesignSurface {
  const meanLine = meanLineOf(airfoil);
  const sections: Section[] = [
    { leadingEdge: root, chord: rootChord, incidence: rootIncidence, meanLine },
    { leadingEdge: tip, chord: tipChord, incidence: tipIncidence, meanLine },
  ];
  return { surface: { name, sections, mirrored, controls }, airfoil, arealDensity };
}

/** Geometry for the solver. The coefficients refer to the wing seen from above. */
export function toAirplane(design: Design): Airplane {
  const { rootChord, tipChord, span } = design.wing;
  const surfaces = designSurfaces(design).map(({ surface }) => surface);
  return {
    surfaces: surfaces.map((surface) => (surface.name === FIN ? cutWhereOthersMeet(surface, surfaces) : surface)),
    reference: { area: (span * (rootChord + tipChord)) / 2, chord: meanChord(rootChord, tipChord), span },
  };
}

/**
 * A tail above or below the wing must keep at least this gap, as a fraction of the wing chord.
 * Closer to each other the result depends on the mesh more than on the airplane (docs/notes.md).
 */
const SMALLEST_GAP = 0.15;

/** True when the tail and the wing overlap from the side and nearly touch at some span position. */
export function isTailInWing({ wing, tail }: Design): boolean {
  if (!tail) return false;
  const tip = wingTip(wing);
  const shared = Math.min(wing.span, tail.span) / 2;
  const stations = 20;
  for (let i = 0; i <= stations; i++) {
    const y = (shared * i) / stations;
    const [onWing, onTail] = [y / (wing.span / 2), y / (tail.span / 2)];
    const wingFront = tip[0] * onWing;
    const wingChord = wing.rootChord + (wing.tipChord - wing.rootChord) * onWing;
    const tailFront = tail.x + y * Math.tan(tail.sweep);
    const tailChord = tail.rootChord + (tail.tipChord - tail.rootChord) * onTail;
    const isBeside = tailFront < wingFront + wingChord && tailFront + tailChord > wingFront;
    if (isBeside && Math.abs(tail.z - tip[2] * onWing) < SMALLEST_GAP * wingChord) return true;
  }
  return false;
}

/**
 * Adds a section to the fin at the height of every surface that starts or ends at it. A section
 * is always the edge of a strip, so the vortices that end there run between two strips. Without
 * it one of them can pass right through a control point, where its velocity has no limit.
 */
function cutWhereOthersMeet(fin: LiftingSurface, surfaces: readonly LiftingSurface[]): LiftingSurface {
  const [bottom, top] = fin.sections;
  const [, y, low] = bottom.leadingEdge;
  const height = top.leadingEdge[2] - low;
  const cuts = surfaces
    .filter((surface) => surface !== fin)
    .flatMap(({ sections }) => sections)
    .filter(({ leadingEdge }) => Math.abs(leadingEdge[1] - y) < 1e-9)
    .map(({ leadingEdge }) => (leadingEdge[2] - low) / height)
    .filter((t) => t > 1e-6 && t < 1 - 1e-6)
    .sort((a, b) => a - b)
    .filter((t, i, all) => i === 0 || t - all[i - 1] > 1e-6);
  const middle = cuts.map((t): Section => ({
    ...bottom,
    leadingEdge: lerp(bottom.leadingEdge, top.leadingEdge, t),
    chord: bottom.chord + (top.chord - bottom.chord) * t,
  }));
  return { ...fin, sections: [bottom, ...middle, top] };
}

/**
 * Mean aerodynamic chord of a straight tapered wing: 2/S * integral of c(y)^2 dy over one half.
 * A rectangular wing with this chord has the same pitching moment.
 */
export const meanChord = (root: number, tip: number): number =>
  ((2 / 3) * (root * root + root * tip + tip * tip)) / (root + tip);

/** Mass of the wing, the tail and the fin, which the user enters only as mass per area. */
export function surfaceMasses(design: Design): Record<'wing' | 'tail' | 'fin', number> {
  const masses = { wing: 0, tail: 0, fin: 0 };
  const key = { [WING]: 'wing', [TAIL]: 'tail', [FIN]: 'fin' } as const;
  for (const surface of designSurfaces(design)) {
    for (const { mass } of surfaceComponents(surface)) masses[key[surface.surface.name as keyof typeof key]] += mass;
  }
  return masses;
}

/** Everything that has mass. Surfaces are cut into strips of even mass per area. */
export function toComponents(design: Design): Component[] {
  const { x, z, length, width, height, mass } = design.fuselage;
  return [
    ...designSurfaces(design).flatMap(surfaceComponents),
    { name: 'Fuselage', mass, position: [x + length / 2, 0, z], size: [length, width, height] },
    ...design.parts.map(({ name, mass, position, size }) => ({ name, mass, position, size })),
  ];
}

const STRIPS = 10;

function surfaceComponents({ surface, airfoil, arealDensity }: DesignSurface): Component[] {
  const { center, thickness } = thicknessOf(airfoil);
  const [root, tip] = surface.sections;
  const [, y, z] = [0, 1, 2].map((axis) => Math.abs(tip.leadingEdge[axis] - root.leadingEdge[axis]) / STRIPS);

  const strips = Array.from({ length: STRIPS }, (_, i): Component => {
    const t = (i + 0.5) / STRIPS;
    const chord = root.chord + (tip.chord - root.chord) * t;
    const [frontX, frontY, frontZ] = lerp(root.leadingEdge, tip.leadingEdge, t);
    // The strip is as thick as its airfoil, across the direction in which it runs.
    const width = Math.hypot(y, z);
    const across = (thickness * chord) / width;
    return {
      name: surface.name,
      mass: arealDensity * chord * width,
      position: [frontX + center * chord, frontY, frontZ],
      size: [chord, y + z * across, z + y * across],
    };
  });
  if (!surface.mirrored) return strips;
  const mirrored = strips.map((strip): Component => {
    const [px, py, pz] = strip.position;
    return { ...strip, position: [px, -py, pz] };
  });
  return [...strips, ...mirrored];
}

/** Where the middle of the material is and how thick it is on average, fractions of the chord. */
export function thicknessOf(airfoil: AirfoilId): { center: number; thickness: number } {
  const { x, upper, lower } = contourOf(airfoil);
  let area = 0;
  let moment = 0;
  for (let i = 1; i < x.length; i++) {
    const step = x[i] - x[i - 1];
    const before = upper[i - 1] - lower[i - 1];
    const after = upper[i] - lower[i];
    area += (step * (before + after)) / 2;
    moment += (step * (before * x[i - 1] + after * x[i])) / 2;
  }
  return { center: moment / area, thickness: area };
}

/**
 * How big the fuselage is along its length, against its largest width and height: a rounded nose,
 * a straight middle and a slim tail. Only for the eye, the solver has no fuselage.
 */
export function fuselageSize(t: number): number {
  const nose = Math.sqrt(1 - Math.max(0, 1 - t / 0.12) ** 2);
  const tail = 1 - 0.72 * Math.max(0, (t - 0.45) / 0.55) ** 1.3;
  return Math.max(0.02, nose * tail);
}
