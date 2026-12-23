import { GRAVITY } from './air.ts';
import { type AirfoilId, airfoilIds, airfoilName, contourOf } from './airfoils.ts';
import { type Design, LIMITS, type PartDesign, parseDesign, serializeDesign } from './design.ts';
import { toComponents } from './designModel.ts';
import { massProperties } from './mass.ts';
import { add, sub, type Vec3 } from './vec3.ts';
import type { XflrAnalysis, XflrFoil, XflrPlane, XflrProject, XflrWing } from './xflr5.ts';

// Turns an airplane from XFLR5 into a design that can be edited here. What cannot be kept
// exactly is said in the notes, because a silent change would spoil every comparison.

export interface Imported {
  design: Design;
  /** What is different from the project, or missing in it. Sentences for the user. */
  notes: string[];
}

/** For controls that are not in the project. */
const USUAL_HINGE = 0.7;
const USUAL_AILERON = { hinge: USUAL_HINGE, from: 0.4, to: 0.95 };
/** Mass per area for a project without the mass of the surfaces [kg/m^2], about that of the trainer. */
const USUAL_DENSITY = { wing: 0.6, tail: 0.4 };
/** Share of the airplane, and how far before the wing it stands, as a fraction of the root chord. */
const USUAL_MOTOR = { mass: 0.1, ahead: 0.6 };
/** Largest distance between two contours that are still the same airfoil, fraction of the chord. */
const SAME_AIRFOIL = 0.003;

export function importPlane(project: XflrProject, plane: XflrPlane): Imported {
  const notes: string[] = [];
  const { wing: xflrWing, elevator, fin: xflrFin } = plane;
  const origin = xflrWing.position;
  const foils = new Map(project.foils.map((foil) => [foil.name, foil]));
  const analysis = project.analyses.find((one) => one.plane === plane.name && one.points.length > 0);

  /** Shape of one surface, with a note about everything that had to be simplified. */
  const convert = (surface: XflrWing, name: string) => {
    const { difference, isBent, ...outline } = outlineOf(surface);
    if (difference > 0.01 * outline.rootChord || isBent) {
      notes.push(
        `The ${name} has several parts in XFLR5. Here it is one straight part with the same area` +
          `${difference > 0.0005 ? `, up to ${(1000 * difference).toFixed(0)} mm different` : ''}.`,
      );
    }
    const matches = surface.sections.map(({ foil }) => closestAirfoil(foils.get(foil), foil));
    const { id, distance } = matches[0];
    if (matches.some((match) => match.id !== id)) notes.push(`The ${name} changes its airfoil. Here it has that of the root.`);
    if (distance > SAME_AIRFOIL) {
      notes.push(`${surface.sections[0].foil} is not in the list here. ${airfoilName(id)} is the closest, up to ${(100 * distance).toFixed(1)} % of the chord away.`);
    }
    // The section where a flap starts and the one where it ends both have a bent airfoil.
    const bent = surface.sections.filter(({ foil }) => foils.get(foil)?.flap);
    const flap = foils.get(bent[0]?.foil)?.flap ?? null;
    const end = surface.sections[surface.sections.length - 1].y;
    const control = flap && bent.length > 1 ? { hinge: flap.hinge, from: bent[0].y / end, to: bent[bent.length - 1].y / end } : null;
    return { ...outline, position: sub(surface.position, origin), airfoil: id, control };
  };
  const wing = convert(xflrWing, 'wing');
  const tail = elevator && convert(elevator, 'tail');
  const fin = xflrFin && convert(xflrFin, 'fin');

  if (Math.hypot(...origin) > 1e-6) notes.push('Everything is measured from the leading edge of the wing root here, so the numbers moved.');
  if (plane.secondWing) notes.push('The second wing is left out, Wingmesh knows only one.');
  if (tail && Math.abs(tail.dihedral) > 1e-3) notes.push('The tail became flat, it has no dihedral here.');
  if (tail && Math.abs(tail.twist) > 1e-3) notes.push('The tail lost its twist.');
  if (plane.isFinSymmetric && fin) notes.push('The part of the fin below its root is left out.');
  if (plane.isFinDouble && fin) notes.push('The two fins stand on the wing tips, the only place for a pair here.');

  const added = [
    ...(wing.control ? [] : ['ailerons']),
    ...(tail && !tail.control ? ['elevator'] : []),
    ...(fin && !fin.control && !plane.isFinDouble ? ['rudder'] : []),
  ];
  if (added.length > 0) notes.push(`Not in the project, so check the size: ${added.join(', ')}.`);
  if (wing.control || tail?.control || fin?.control) notes.push('Deflected controls went back to neutral.');

  const tipHeight = (wing.span / 2) * Math.tan(wing.dihedral);
  const design: Design = {
    name: plane.name.trim().slice(0, 100) || 'From XFLR5',
    elevatorNeutral: 0,
    wing: {
      span: wing.span,
      rootChord: wing.rootChord,
      tipChord: wing.tipChord,
      sweep: Math.atan((2 * wing.tipOffset) / wing.span),
      dihedral: wing.dihedral,
      incidence: wing.incidence,
      twist: wing.twist,
      airfoil: wing.airfoil,
      arealDensity: xflrWing.mass / wing.area,
      aileron: wing.control ?? USUAL_AILERON,
    },
    tail: elevator && tail && {
      x: tail.position[0],
      z: tail.position[2],
      span: tail.span,
      rootChord: tail.rootChord,
      tipChord: tail.tipChord,
      sweep: Math.atan((2 * tail.tipOffset) / tail.span),
      incidence: tail.incidence,
      airfoil: tail.airfoil,
      arealDensity: elevator.mass / tail.area,
      hinge: tail.control?.hinge ?? USUAL_HINGE,
    },
    // For a fin the half span is its height, and its area is that of one half.
    fin: xflrFin && fin && {
      place: plane.isFinDouble ? 'wingtips' : 'fuselage',
      x: fin.position[0] - (plane.isFinDouble ? wing.tipOffset : 0),
      z: fin.position[2] - (plane.isFinDouble ? tipHeight : 0),
      height: fin.span / 2,
      rootChord: fin.rootChord,
      tipChord: fin.tipChord,
      sweep: Math.atan((2 * fin.tipOffset) / fin.span),
      airfoil: fin.airfoil,
      arealDensity: xflrFin.mass / (plane.isFinDouble ? fin.area : fin.area / 2),
      hinge: fin.control?.hinge ?? USUAL_HINGE,
    },
    fuselage: { x: 0, z: 0, length: 1, width: 0.05, height: 0.05, mass: 0 }, // guessed below
    motor: { thrust: 0, topSpeed: 20 },
    parts: partsOf(plane, origin),
  };

  if (hasAllInOnePoint(design)) {
    spreadMass(design);
    notes.push('All the mass was in one point. The usual mass of the wing, tail and motor was taken out of it, the CG stays.');
  }
  if (!design.parts.some(({ kind }) => kind === 'motor')) {
    notes.push('No part is named motor, so there is no propeller. Set the kind of one part to Motor.');
  }
  design.fuselage = guessFuselage(design);
  const { mass, centerOfGravity } = massProperties(toComponents(design));
  design.motor = { thrust: Math.min(0.8 * mass * GRAVITY, LIMITS.motor.thrust[1]), topSpeed: Math.max(20, 2 * (analysis?.speed ?? 0)) };
  notes.push('The fuselage and the motor are a guess, they are not in the project.');
  if (analysis) notes.push(...compareMass(analysis, mass, add(centerOfGravity, origin)));

  // The same check as for a saved file, so the editor never gets a number it cannot show.
  return { design: parseDesign(serializeDesign(rounded(design))), notes: [...new Set(notes)] };
}

interface Outline {
  /** Both halves together, seen from above. */
  span: number;
  area: number;
  rootChord: number;
  tipChord: number;
  /** How far the leading edge of the tip is behind that of the root. */
  tipOffset: number;
  dihedral: number;
  incidence: number;
  twist: number;
  /** Largest distance between the edges of the surface in XFLR5 and here. */
  difference: number;
  /** The dihedral or the twist does not change evenly. */
  isBent: boolean;
}

/**
 * One straight taper instead of several parts. It keeps the span, the root chord, the area and
 * the mean position of the quarter chord. The last two decide about the lift and the neutral point.
 */
function outlineOf({ sections, tilt }: XflrWing): Outline {
  if (sections.length < 2) throw new Error('A surface in the project has only one section');
  const [root] = sections;
  let [y, z] = [0, 0];
  const stations = sections.map(({ y: along, chord, offset, twist }, i) => {
    if (i > 0) {
      const before = sections[i - 1];
      y += (along - before.y) * Math.cos(before.dihedral);
      z += (along - before.y) * Math.sin(before.dihedral);
    }
    return { y, z, x: offset - root.offset, chord, twist };
  });
  const half = y;
  const tipHeight = z;

  type Station = (typeof stations)[number];
  /** Integral along the half span. Simpson's rule is exact here, everything is at most quadratic. */
  const integral = (value: (at: Station) => number, line: readonly Station[]) => {
    let sum = 0;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      sum += ((b.y - a.y) / 6) * (value(a) + 4 * value(between(a, b, 0.5)) + value(b));
    }
    return sum;
  };
  const between = (a: Station, b: Station, t: number): Station => ({
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    x: a.x + (b.x - a.x) * t,
    chord: a.chord + (b.chord - a.chord) * t,
    twist: a.twist + (b.twist - a.twist) * t,
  });

  const halfArea = integral(({ chord }) => chord, stations);
  const tipChord = Math.max((2 * halfArea) / half - root.chord, LIMITS.wing.tipChord[0]);
  const tip = { ...stations[stations.length - 1], chord: tipChord };
  // The quarter chord is at x + chord / 4. Moving the tip aft by one unit moves point y by y / half.
  const wanted = integral(({ x, chord }) => (x + chord / 4) * chord, stations);
  const line = [stations[0], { ...tip, x: 0 }];
  const tipOffset =
    (wanted - integral(({ chord }) => chord ** 2 / 4, line)) / integral(({ y: at, chord }) => (at / half) * chord, line);

  let difference = 0;
  let isBent = false;
  for (const station of stations) {
    const straight = between(stations[0], { ...tip, x: tipOffset }, station.y / half);
    const front = Math.abs(station.x - straight.x);
    const back = Math.abs(station.x + station.chord - straight.x - straight.chord);
    difference = Math.max(difference, front, back, Math.abs(station.z - straight.z));
    if (Math.abs(station.twist - straight.twist) > 0.003) isBent = true;
  }
  return {
    span: 2 * half,
    area: 2 * halfArea,
    rootChord: root.chord,
    tipChord,
    tipOffset,
    dihedral: Math.atan2(tipHeight, half),
    incidence: tilt + root.twist,
    twist: tip.twist - root.twist,
    difference,
    isBent,
  };
}

/** Compares the shapes, because a project can call an airfoil anything. */
export function closestAirfoil(foil: XflrFoil | undefined, name: string): { id: AirfoilId; distance: number } {
  if (!foil) throw new Error(`The airfoil ${name} is missing in the project`);
  const { points } = foil;
  const nose = points.reduce((first, point, i) => (point[0] < points[first][0] ? i : first), 0);
  const upper = points.slice(0, nose + 1).reverse();
  const lower = points.slice(nose);
  let best = { id: airfoilIds[0], distance: Infinity };
  for (const id of airfoilIds) {
    const contour = contourOf(id);
    let distance = 0;
    contour.x.forEach((x, i) => {
      if (x < 0.02) return; // the round nose is too steep to compare heights
      distance = Math.max(distance, Math.abs(contour.upper[i] - heightAt(upper, x)), Math.abs(contour.lower[i] - heightAt(lower, x)));
    });
    if (distance < best.distance) best = { id, distance };
  }
  return best;
}

function heightAt(side: readonly (readonly [number, number])[], x: number): number {
  const i = Math.max(1, side.findIndex((point) => point[0] >= x));
  const [a, b] = [side[i - 1], side[i]];
  return b[0] === a[0] ? a[1] : a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
}

function partsOf({ masses, wing, elevator, fin }: XflrPlane, origin: Vec3): PartDesign[] {
  // Masses of a surface are measured from the surface.
  const onSurfaces = [wing, elevator, fin].flatMap((surface) =>
    surface ? surface.masses.map((one) => ({ ...one, position: add(one.position, surface.position) })) : [],
  );
  return [...masses, ...onSurfaces]
    .filter(({ mass }) => mass > 0)
    .map(({ name, mass, position }): PartDesign => ({
      name: name.trim().slice(0, 100) || 'Part',
      kind: /bat/i.test(name) ? 'battery' : /motor/i.test(name) ? 'motor' : 'other',
      mass,
      position: sub(position, origin),
      size: [0.04, 0.03, 0.02],
    }));
}

const hasAllInOnePoint = ({ parts, wing, tail, fin }: Design): boolean =>
  parts.length === 1 && [wing, tail, fin].every((surface) => !surface || surface.arealDensity === 0);

/**
 * A single point has no inertia, so the airplane would turn in no time. And without a motor
 * among the parts it has no propeller. The surfaces get their usual mass, at most half of the
 * airplane, the motor stands at the nose, and the rest moves so that the CG stays.
 */
function spreadMass(design: Design): void {
  const [point] = design.parts;
  design.parts = [];
  const surfaces = [design.wing, design.tail, design.fin];
  const setDensity = (share: number) =>
    surfaces.forEach((surface, i) => {
      if (surface) surface.arealDensity = share * (i === 0 ? USUAL_DENSITY.wing : USUAL_DENSITY.tail);
    });
  setDensity(1);
  setDensity(Math.min(1, (0.5 * point.mass) / massProperties(toComponents(design)).mass));
  const front = -USUAL_MOTOR.ahead * design.wing.rootChord;
  design.parts = [
    { name: 'Motor', kind: 'motor', mass: USUAL_MOTOR.mass * point.mass, position: [front, 0, 0], size: [0.03, 0.03, 0.03] },
  ];
  const { mass, centerOfGravity } = massProperties(toComponents(design));
  const rest = point.mass - mass;
  const [x, y, z] = point.position.map((at, axis) => (at * point.mass - centerOfGravity[axis] * mass) / rest);
  design.parts.push({ ...point, name: 'Everything else', kind: 'other', mass: rest, position: [x, y, z] });
}

/** From the foremost part to the end of the tail, just below the wing, without mass. */
function guessFuselage({ wing, tail, fin, parts }: Design): Design['fuselage'] {
  const front = Math.min(-USUAL_MOTOR.ahead * wing.rootChord, ...parts.map(({ position, size }) => position[0] - size[0] / 2));
  const back = Math.max(wing.rootChord, ...[tail, fin].map((surface) => (surface ? surface.x + surface.rootChord : 0)));
  const width = Math.min(0.15, Math.max(0.02, 0.05 * (back - front)));
  return { x: front, z: -width / 2, length: back - front, width, height: width, mass: 0 };
}

/** An analysis can have a mass and a CG typed by hand, different from those of the airplane. */
function compareMass(analysis: XflrAnalysis, mass: number, centerOfGravity: Vec3): string[] {
  const moved = analysis.centerOfGravity[0] - centerOfGravity[0];
  const isSame = Math.abs(analysis.mass / mass - 1) < 0.01 && Math.abs(moved) < 0.001;
  if (isSame) return [];
  const show = (kg: number, x: number) => `${(1000 * kg).toFixed(0)} g with the CG at ${(1000 * x).toFixed(0)} mm`;
  return [`The analysis used ${show(analysis.mass, analysis.centerOfGravity[0])}, the airplane here has ${show(mass, centerOfGravity[0])}.`];
}

/** Without the last digits, which are only noise of the conversion from degrees and of the integrals. */
const rounded = (design: Design): Design =>
  JSON.parse(JSON.stringify(design, (_, value: unknown) => (typeof value === 'number' ? Number(value.toFixed(8)) : value))) as Design;
