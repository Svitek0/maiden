import { factorize, solveLinear } from '../lu.ts';
import { add, cross, dot, lerp, norm, scale, sub, type Vec3 } from '../vec3.ts';
import type { Spacing, XflrAnalysis, XflrFoil, XflrPlane, XflrWing } from '../xflr5.ts';

// The method XFLR5 calls VLM1, written again from its description: horseshoe vortices on the
// cambered surface. It gives the numbers saved in the project, so it shows what XFLR5 really
// computes. Then one thing at a time can be changed to see where a difference from Wingmesh
// comes from. Only for tests.

export interface LatticeOptions {
  /** Panels instead of those in the project: along the chord and along one half of the span. */
  panels?: { chordwise: number; spanwise: number };
  /**
   * Where a strip has its control points. XFLR5 has them in the middle of the width. On strips
   * that get narrow towards the tip, the middle of the angle converges much faster.
   */
  controlPoints?: 'middle of the width' | 'middle of the angle';
  /** XFLR5 lets the vortices go straight back from every panel, also off a turned flap. */
  legs?: 'straight' | 'along the surface';
  surfaces?: readonly ('wing' | 'elevator' | 'fin')[];
}

export interface Panel {
  start: Vec3;
  end: Vec3;
  control: Vec3;
  normal: Vec3;
  /** Corners that the two legs pass before they leave, empty for straight ones. */
  startLeg: Vec3[];
  endLeg: Vec3[];
}

export interface LatticeResult {
  CL: number;
  CDi: number;
  Cm: number;
  /** Positive rolls right. */
  Cl: number;
}

export function xflrLattice(plane: XflrPlane, foils: readonly XflrFoil[], options: LatticeOptions = {}): Panel[] {
  const { surfaces = ['wing', 'elevator', 'fin'], controlPoints = 'middle of the width', legs = 'straight' } = options;
  const panels: Panel[] = [];

  const build = (surface: XflrWing, isFin: boolean, side: 1 | -1) => {
    const lineOf = (name: string) => middleLine(foils.find((foil) => foil.name === name)!);
    for (let i = 1; i < surface.sections.length; i++) {
      const [inner, outer] = [surface.sections[i - 1], surface.sections[i]];
      if (outer.y - inner.y < 1e-9) continue;
      const [innerLine, outerLine] = [inner, outer].map((section) => lineOf(side > 0 ? section.foil : section.leftFoil));
      const { chordwise, spanwise } = options.panels ?? inner.panels;
      const place = PLACES[inner.panels.spanSpacing];

      const at = (x: number, t: number): Vec3 => {
        const chord = inner.chord + (outer.chord - inner.chord) * t;
        const y = inner.y + (outer.y - inner.y) * t;
        const height = innerLine(x) * inner.chord * (1 - t) + outerLine(x) * outer.chord * t;
        const [left, , bottom] = surface.position;
        const aft = left + inner.offset + (outer.offset - inner.offset) * t + x * chord;
        return isFin ? [aft, height, bottom + y] : [aft, side * y, bottom + height];
      };
      const edges = Array.from({ length: chordwise + 1 }, (_, k) => PLACES[inner.panels.chordSpacing](k / chordwise));

      for (let k = 0; k < spanwise; k++) {
        const [near, far] = [place(k / spanwise), place((k + 1) / spanwise)];
        const middle = controlPoints === 'middle of the width' ? (near + far) / 2 : place((k + 0.5) / spanwise);
        const [left, right] = side > 0 ? [near, far] : [far, near];
        for (let row = 0; row < chordwise; row++) {
          const [front, back] = [edges[row], edges[row + 1]];
          const diagonals = cross(sub(at(back, right), at(front, left)), sub(at(front, right), at(back, left)));
          const leg = (t: number) => (legs === 'straight' ? [] : edges.slice(row + 1).map((x) => at(x, t)));
          panels.push({
            start: lerp(at(front, left), at(back, left), 0.25),
            end: lerp(at(front, right), at(back, right), 0.25),
            control: lerp(at(front, middle), at(back, middle), 0.75),
            normal: scale(diagonals, 1 / norm(diagonals)),
            startLeg: leg(left),
            endLeg: leg(right),
          });
        }
      }
    }
  };
  for (const [name, surface] of [['wing', plane.wing], ['elevator', plane.elevator]] as const) {
    if (surface && surfaces.includes(name)) for (const side of [1, -1] as const) build(surface, false, side);
  }
  if (plane.fin && surfaces.includes('fin')) build(plane.fin, true, 1);
  return panels;
}

const PLACES: Record<Spacing, (t: number) => number> = {
  cosine: (t) => (1 - Math.cos(Math.PI * t)) / 2,
  sine: (t) => 1 - Math.cos((Math.PI / 2) * t),
  'inverse sine': (t) => Math.sin((Math.PI / 2) * t),
  uniform: (t) => t,
};

/** Middle between both sides. A flap turns it about the hinge, and the chord is stretched back to its full length. */
function middleLine({ points, flap }: XflrFoil): (x: number) => number {
  const nose = points.reduce((first, point, i) => (point[0] < points[first][0] ? i : first), 0);
  const [upper, lower] = [points.slice(0, nose + 1).reverse(), points.slice(nose)];
  const straight = (x: number) => (heightAt(upper, x) + heightAt(lower, x)) / 2;
  if (!flap) return straight;
  const { hinge, angle } = flap;
  const pivot = straight(hinge);
  const turned = upper.map(([x]): [number, number] => {
    if (x <= hinge) return [x, straight(x)];
    const [dx, dz] = [x - hinge, straight(x) - pivot];
    return [hinge + dx * Math.cos(angle) + dz * Math.sin(angle), pivot + dz * Math.cos(angle) - dx * Math.sin(angle)];
  });
  const length = turned[turned.length - 1][0];
  return (x) => heightAt(turned, x * length);
}

function heightAt(side: readonly (readonly [number, number])[], x: number): number {
  const found = side.findIndex((point) => point[0] >= x);
  const i = found === -1 ? side.length - 1 : Math.max(1, found);
  const [a, b] = [side[i - 1], side[i]];
  return b[0] === a[0] ? a[1] : a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
}

/** Lift and drag from the wake far behind, as in XFLR5. Moments from the forces on the vortices. */
export function solveLattice(panels: readonly Panel[], analysis: XflrAnalysis, alphas: readonly number[]): LatticeResult[] {
  const { centerOfGravity, reference } = analysis;
  const count = panels.length;
  const matrix = new Float64Array(count * count);
  panels.forEach((target, i) =>
    panels.forEach((source, j) => {
      matrix[i * count + j] = dot(horseshoe(source, target.control), target.normal);
    }),
  );
  const lu = factorize(matrix, count);
  // Any angle is a mix of wind along x and wind along z.
  const [alongX, alongZ] = [0, 2].map((axis) => solveLinear(lu, Float64Array.from(panels, ({ normal }) => -normal[axis])));

  return alphas.map((alpha) => {
    const wind: Vec3 = [Math.cos(alpha), 0, Math.sin(alpha)];
    const up: Vec3 = [-Math.sin(alpha), 0, Math.cos(alpha)];
    const strength = alongX.map((value, i) => value * wind[0] + alongZ[i] * wind[2]);
    let far: Vec3 = [0, 0, 0];
    let moment: Vec3 = [0, 0, 0];
    panels.forEach((panel, i) => {
      const vortex = sub(panel.end, panel.start);
      let wash: Vec3 = [0, 0, 0];
      panels.forEach((source, j) => {
        wash = add(wash, scale(wakeWash(source, panel.control), strength[j] / 2)); // half of the wash far behind
      });
      far = add(far, scale(cross(add(wind, wash), vortex), 2 * strength[i]));
      const force = scale(cross(wind, vortex), 2 * strength[i]);
      moment = add(moment, cross(sub(lerp(panel.start, panel.end, 0.5), centerOfGravity), force));
    });
    const { area, chord, span } = reference;
    // In geometry axes a positive moment about x lifts the right wing.
    return { CL: dot(far, up) / area, CDi: dot(far, wind) / area, Cm: moment[1] / (area * chord), Cl: -moment[0] / (area * span) };
  });
}

const CORE = 1e-4;

function horseshoe({ start, end, startLeg, endLeg }: Panel, at: Vec3): Vec3 {
  return add(segment(start, end, at), sub(leg(end, endLeg, at), leg(start, startLeg, at)));
}

/** Along the corners and then straight back for ever. */
function leg(from: Vec3, corners: readonly Vec3[], at: Vec3): Vec3 {
  let sum: Vec3 = [0, 0, 0];
  for (const corner of corners) {
    sum = add(sum, segment(from, corner, at));
    from = corner;
  }
  const r = sub(at, from);
  return add(sum, across(r, 1 + r[0] / norm(r)));
}

/** Far behind only the straight ends of the legs are left. */
function wakeWash({ start, end, startLeg, endLeg }: Panel, at: Vec3): Vec3 {
  const last = (from: Vec3, corners: readonly Vec3[]) => sub(at, corners[corners.length - 1] ?? from);
  return sub(across(last(end, endLeg), 2), across(last(start, startLeg), 2));
}

function across([, y, z]: Vec3, share: number): Vec3 {
  const distance = y * y + z * z;
  if (distance < CORE * CORE) return [0, 0, 0];
  const k = share / (4 * Math.PI * distance);
  return [0, -z * k, y * k];
}

/** Biot-Savart law for a straight piece of a vortex with unit strength. */
function segment(a: Vec3, b: Vec3, at: Vec3): Vec3 {
  const [along, r1, r2] = [sub(b, a), sub(at, a), sub(at, b)];
  const normal = cross(r1, r2);
  const squared = dot(normal, normal);
  if (squared <= CORE * CORE * dot(along, along)) return [0, 0, 0];
  return scale(normal, (dot(along, r1) / norm(r1) - dot(along, r2) / norm(r2)) / (4 * Math.PI * squared));
}
