import type { Airplane, LiftingSurface, Section } from './airplane.ts';
import { panelSlopes } from './meanLine.ts';
import { cross, lerp, norm, sub, unit, type Vec3 } from './vec3.ts';

export interface MeshOptions {
  /** Panels from root to tip, one number for all surfaces or one for each. A mirrored surface gets this many on each half. */
  spanwise: number | readonly number[];
  /** Panels from leading to trailing edge, all the same length. */
  chordwise: number;
}

/**
 * Panels are ordered strip by strip, inside a strip from leading to trailing edge,
 * so panel = strip * chordwise + row. Points are packed as x, y, z triplets.
 *
 * Panels are drawn with zero incidence and without camber. Both only tilt the normals.
 * The wake is parallel to the x axis, so this keeps it in the plane of the panels.
 * On tilted panels it would peel off and spoil the result on fine meshes.
 */
export interface Mesh {
  count: number;
  chordwise: number;
  /** Index into airplane.surfaces for every strip. */
  surfaceOfStrip: number[];
  /** Chord in the middle of every strip. */
  chordOfStrip: number[];
  /** Ends of the bound vortex at 1/4 of the panel. It runs left to right (fin: bottom to top). */
  vortexStart: Float64Array;
  vortexEnd: Float64Array;
  /** Point on the bound vortex where its force is evaluated. */
  forcePoint: Float64Array;
  /** Where the flow must not pass through the panel: 3/4 of its length. */
  controlPoint: Float64Array;
  /**
   * Unit normal, chord direction x span direction. Up for a wing, left for a fin. Tilted by the
   * camber and the incidence so that the flat panel stops the same wind as the real surface.
   */
  normal: Float64Array;
  area: Float64Array;
  /** Trailing edge of every strip, where the wake leaves the airplane. */
  wakeStart: Float64Array;
  wakeEnd: Float64Array;
  wakePoint: Float64Array;
  /** Change of the slope of every panel for a unit deflection of each control. */
  controls: Map<string, Float64Array>;
}

/** The airfoil at one spanwise station. */
interface Station {
  front: Vec3;
  back: Vec3;
  /** Slope of every panel along the chord against the x axis, from camber and incidence. */
  slopes: number[];
}

/** `middle` is halfway in the angle that sets the spacing, not halfway in width. See spanStrips. */
interface Strip {
  left: Station;
  middle: Station;
  right: Station;
  /** Ends of the strip as fractions of the span from root to tip. */
  from: number;
  to: number;
  /** Left half of a mirrored surface. */
  isMirrorImage: boolean;
}

export function buildMesh(airplane: Airplane, { spanwise, chordwise }: MeshOptions): Mesh {
  const strips = airplane.surfaces.flatMap((surface, index) =>
    surfaceStrips(surface, typeof spanwise === 'number' ? spanwise : spanwise[index], chordwise).map((strip) => ({ index, ...strip })),
  );
  const count = strips.length * chordwise;
  const mesh: Mesh = {
    count,
    chordwise,
    surfaceOfStrip: strips.map((strip) => strip.index),
    chordOfStrip: strips.map(({ middle }) => middle.back[0] - middle.front[0]),
    vortexStart: new Float64Array(3 * count),
    vortexEnd: new Float64Array(3 * count),
    forcePoint: new Float64Array(3 * count),
    controlPoint: new Float64Array(3 * count),
    normal: new Float64Array(3 * count),
    area: new Float64Array(count),
    wakeStart: new Float64Array(3 * strips.length),
    wakeEnd: new Float64Array(3 * strips.length),
    wakePoint: new Float64Array(3 * strips.length),
    controls: new Map(),
  };

  strips.forEach(({ left, middle, right }, strip) => {
    mesh.wakeStart.set(left.back, 3 * strip);
    mesh.wakeEnd.set(right.back, 3 * strip);
    mesh.wakePoint.set(middle.back, 3 * strip);

    for (let row = 0; row < chordwise; row++) {
      const panel = strip * chordwise + row;
      const at = (station: Station, fraction: number) =>
        lerp(station.front, station.back, (row + fraction) / chordwise);

      mesh.vortexStart.set(at(left, 0.25), 3 * panel);
      mesh.vortexEnd.set(at(right, 0.25), 3 * panel);
      mesh.forcePoint.set(at(middle, 0.25), 3 * panel);
      mesh.controlPoint.set(at(middle, 0.75), 3 * panel);

      // The cross product of the diagonals is normal to the panel and twice its area long.
      const doubleArea = cross(sub(at(right, 1), at(left, 0)), sub(at(right, 0), at(left, 1)));
      mesh.area[panel] = norm(doubleArea) / 2;
      mesh.normal.set(unit(sub(unit(doubleArea), [middle.slopes[row], 0, 0])), 3 * panel);
    }
  });

  strips.forEach((strip, index) => {
    // A control that ends inside a strip counts partly, so results change smoothly when it is resized.
    for (const control of airplane.surfaces[strip.index].controls ?? []) {
      if (!mesh.controls.has(control.name)) mesh.controls.set(control.name, new Float64Array(count));
      const moving = mesh.controls.get(control.name)!;
      const direction = control.opposite && !strip.isMirrorImage ? -1 : 1;
      const spanCovered = overlap(strip.from, strip.to, control.from, control.to);
      // A deflected control is a mean line bent down behind the hinge. Down is a negative slope.
      const bent = { x: [0, control.hinge, 1], z: [0, 0, control.hinge - 1] };
      panelSlopes(bent, chordwise).forEach((slope, row) => {
        moving[index * chordwise + row] -= direction * spanCovered * slope;
      });
    }
  });
  return mesh;
}

/** Fraction of the interval a..b that lies inside from..to. */
const overlap = (a: number, b: number, from: number, to: number) =>
  Math.max(0, Math.min(b, to) - Math.max(a, from)) / (b - a);

/** Strips of the whole surface. A mirrored one runs from the left tip to the right tip. */
function surfaceStrips(surface: LiftingSurface, spanwise: number, chordwise: number): Strip[] {
  const strips = spanStrips(surface, spanwise, chordwise);
  if (!surface.mirrored) return strips;
  const leftHalf = strips.map(({ left, middle, right, ...strip }) => ({
    ...strip,
    isMirrorImage: true,
    left: mirrorStation(right),
    middle: mirrorStation(middle),
    right: mirrorStation(left),
  }));
  return [...leftHalf.reverse(), ...strips];
}

const mirror = ([x, y, z]: Vec3): Vec3 => [x, -y, z];
const mirrorStation = ({ front, back, slopes }: Station): Station => ({
  front: mirror(front),
  back: mirror(back),
  slopes,
});

/**
 * Strips from root to tip. The span position comes from an angle that runs evenly along the
 * strips, so they get narrower towards both ends. The lift changes fastest at the tips and
 * at the root of the tail, where the fin joins it.
 * The control points sit in the middle of the angle. This makes the lattice accurate with
 * few strips, while points in the middle of the width converge slowly (docs/notes.md).
 * Every section lies exactly on the edge of a strip.
 */
function spanStrips(surface: LiftingSurface, spanwise: number, chordwise: number): Strip[] {
  const { sections } = surface;
  if (sections.length < 2) throw new Error(`${surface.name}: a surface needs at least two sections`);

  const position = [0]; // distance of each section from the root, seen from the front
  for (let i = 1; i < sections.length; i++) {
    const step = frontViewDistance(sections[i - 1], sections[i]);
    if (!(step > 0)) throw new Error(`${surface.name}: sections ${i} and ${i + 1} are at the same span position`);
    position.push(position[i - 1] + step);
  }
  const span = position[position.length - 1];
  const slopes = sections.map(({ meanLine, incidence }) => {
    const camber = meanLine ? panelSlopes(meanLine, chordwise) : new Array<number>(chordwise).fill(0);
    // The vortices stay in the flat plane, so what counts is the part of the wind that blows
    // across the turned surface. That is the sine of the angle, not its slope.
    return camber.map((slope) => slope - Math.sin(incidence));
  });

  // u is the angle scaled to 0..1, s is the fraction of the span.
  const toSpan = (u: number) => (1 - Math.cos(Math.PI * u)) / 2;
  const toU = (s: number) => Math.acos(1 - 2 * s) / Math.PI;

  const strips: Strip[] = [];
  for (let i = 1; i < sections.length; i++) {
    const uStart = toU(position[i - 1] / span);
    const uEnd = toU(position[i] / span);
    const panels = Math.max(1, Math.round(uEnd * spanwise) - Math.round(uStart * spanwise));
    const spanAt = (k: number) => toSpan(uStart + ((uEnd - uStart) * k) / panels);
    const stationAt = (k: number): Station => {
      const s = spanAt(k);
      const t = (s * span - position[i - 1]) / (position[i] - position[i - 1]);
      return {
        ...blend(sections[i - 1], sections[i], t),
        slopes: slopes[i].map((outer, row) => mix(slopes[i - 1][row], outer, t)),
      };
    };
    for (let k = 0; k < panels; k++) {
      strips.push({
        left: stationAt(k),
        middle: stationAt(k + 0.5),
        right: stationAt(k + 1),
        from: spanAt(k),
        to: spanAt(k + 1),
        isMirrorImage: false,
      });
    }
  }
  return strips;
}

const frontViewDistance = (a: Section, b: Section) =>
  Math.hypot(b.leadingEdge[1] - a.leadingEdge[1], b.leadingEdge[2] - a.leadingEdge[2]);

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Chord between two sections, t = 0 at the inner one. */
function blend(inner: Section, outer: Section, t: number): Pick<Station, 'front' | 'back'> {
  const front = lerp(inner.leadingEdge, outer.leadingEdge, t);
  return { front, back: [front[0] + mix(inner.chord, outer.chord, t), front[1], front[2]] };
}
