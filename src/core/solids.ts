import { type AirfoilId, contourOf } from './airfoils.ts';
import type { Design } from './design.ts';
import { type DesignSurface, designSurfaces, FIN, TAIL, WING } from './designModel.ts';
import { controlPoints, curveAt, DEGREE, knotsFor, parametersFor } from './spline.ts';
import { add, cross, dot, lerp, norm, scale, sub, unit, type Vec3 } from './vec3.ts';

// Closed bodies of the wing, the tails and their controls, for CAD programs and printers.
// A surface has two airfoils, one at the root and one at the tip, joined by straight lines.
// Every body is made of faces that share their edges, so nothing leaks. Same axes as the design.

export interface SolidOptions {
  wing: boolean;
  tail: boolean;
  fin: boolean;
  /** Controls as bodies of their own, cut out of the surface at the hinge. */
  areControlsSeparate: boolean;
  /** Only the right half of the wing and of the tail. */
  isHalf: boolean;
  /** Least room around a separate control [m]. */
  gap: number;
  /** Least thickness of the trailing edge [m]. A sharp one cannot be made. */
  trailingEdge: number;
}

/** Curve of an airfoil at one place of the span. `u` runs from the upper trailing edge around the nose. */
export interface SectionCurve {
  knots: readonly number[];
  control: readonly Vec3[];
}

export interface Edge {
  /** Numbers of vertices. An edge on a curve runs the way its `u` grows. */
  start: number;
  end: number;
  /** Null for a straight line. */
  curve: SectionCurve | null;
}

/** Straight lines from a curve at the root to a curve at the tip. */
export interface RuledSurface {
  kind: 'ruled';
  /** 3 for the skin, 1 for a twisted wall. */
  degree: 1 | 3;
  knots: readonly number[];
  root: readonly Vec3[];
  tip: readonly Vec3[];
  /** Whether (root to tip) x (along the curve) points out of the body. */
  isOutward: boolean;
}

export type Surface = RuledSurface | { kind: 'plane'; normal: Vec3 };

export interface Face {
  surface: Surface;
  /** Counterclockwise when seen from outside. */
  loop: { edge: number; isForward: boolean }[];
  triangles: Triangle[];
}

export type Triangle = readonly [Vec3, Vec3, Vec3];

export interface Body {
  name: string;
  /** An aileron, an elevator or a rudder cut out of its surface. */
  isControl: boolean;
  vertices: Vec3[];
  edges: Edge[];
  faces: Face[];
}

/** One side of a face before the faces are joined. */
interface Side {
  from: Vec3;
  to: Vec3;
  curve: SectionCurve | null;
  /** Against the direction in which `u` grows. */
  isBackward: boolean;
}

interface Patch {
  surface: Surface;
  sides: Side[];
  triangles: Triangle[];
}

export function solidsOf(design: Design, options: SolidOptions): Body[] {
  const wanted = { [WING]: options.wing, [TAIL]: options.tail, [FIN]: options.fin };
  return designSurfaces(design)
    .filter(({ surface }) => wanted[surface.name as keyof typeof wanted])
    .flatMap((part) => bodiesOf(part, options));
}

export const isAnyControl = (design: Design): boolean => designSurfaces(design).some((part) => controlOf(part) !== null);

/** Enclosed volume [m^3]. */
export const volumeOf = ({ faces }: Body): number =>
  faces.flatMap(({ triangles }) => triangles).reduce((sum, [a, b, c]) => sum + dot(a, cross(b, c)) / 6, 0);

/** A hinge closer to the edge than this cuts nothing: the whole surface turns, or none of it. */
const LEAST_PART = 0.02;

function controlOf({ surface }: DesignSurface) {
  const control = surface.controls?.[0];
  if (!control || control.hinge < LEAST_PART || control.hinge > 1 - LEAST_PART) return null;
  const from = control.from < LEAST_PART ? 0 : control.from;
  const to = control.to > 1 - LEAST_PART ? 1 : control.to;
  // On a flying wing the same part is the aileron and the elevator.
  const name = surface.controls!.length > 1 ? 'elevon' : control.name;
  return { name, hinge: control.hinge, from, to };
}

function bodiesOf(part: DesignSurface, { areControlsSeparate, isHalf, gap, trailingEdge }: SolidOptions): Body[] {
  const { surface } = part;
  const label = surface.name === FIN ? 'Fin' : surface.name;
  const [root, tip] = surface.sections;
  const panel = new Panel(part, trailingEdge);
  /** Both halves of a wing meet in the middle. Fins on the wing tips are two bodies. */
  const meets = surface.mirrored === true && Math.abs(root.leadingEdge[1]) < 1e-9;
  const isPair = surface.mirrored === true && !meets;
  const isWhole = meets && !isHalf;

  const mirrored = (patches: Patch[]) => patches.map(mirrorPatch);
  const both = (name: string, patches: Patch[], isControl: boolean): Body[] => [
    ...(isHalf ? [] : [weld(`Left ${name}`, mirrored(patches), isControl)]),
    weld(`Right ${name}`, patches, isControl),
  ];
  const joined = (name: string, patches: Patch[], isControl: boolean): Body[] => {
    if (isWhole) return [weld(name, [...patches, ...mirrored(patches)], isControl)];
    return isPair ? both(name.toLowerCase(), patches, isControl) : [weld(name, patches, isControl)];
  };

  const control = areControlsSeparate ? controlOf(part) : null;
  if (!control) return joined(label, panel.fixed([{ from: 0, to: 1, isCut: false }], null, !isWhole), false);

  const { hinge, from, to } = control;
  // The hinge line has to stay straight, so the gap is a part of the chord: this much where it is narrowest.
  const halfGap = Math.min(gap / 2 / Math.min(root.chord, tip.chord), (1 - hinge) / 2, hinge / 2);
  const end = Math.min(gap / norm(sub(tip.leadingEdge, root.leadingEdge)), (to - from) / 4);
  const spans = [
    { from: 0, to: from, isCut: false },
    { from, to, isCut: true },
    { from: to, to: 1, isCut: false },
  ].filter((span) => span.to > span.from);
  const fixed = panel.fixed(spans, panel.cutAt(hinge - halfGap), !isWhole);

  // Ailerons turn against each other, so they never meet. Other controls may go through the middle.
  const isAileron = surface.controls![0].opposite === true;
  const inner = from > 0 ? from + end : isAileron ? end / 2 : 0;
  const outer = to < 1 ? to - end : 1;
  const passes = isWhole && !isAileron && from === 0;
  const moving = panel.moving(inner, outer, panel.cutAt(hinge + halfGap), !passes);
  const name = control.name.charAt(0).toUpperCase() + control.name.slice(1);
  return [
    ...joined(label, fixed, false),
    ...(passes ? joined(name, moving, true) : surface.mirrored ? both(control.name, moving, true) : [weld(name, moving, true)]),
  ];
}

interface Span {
  from: number;
  to: number;
  /** The part behind the hinge is missing. */
  isCut: boolean;
}

/** Where a line across the airfoil meets its upper and lower side, as `u`. */
type Cut = readonly [upper: number, lower: number];
const WHOLE: Cut = [0, 1];

/** One half of a surface: every point has a place along the span, `t`, and around the airfoil, `u`. */
class Panel {
  readonly #knots: number[];
  readonly #root: Vec3[];
  readonly #tip: Vec3[];
  /** Outward along the span. */
  readonly #along: Vec3;
  /** Pairs of points above each other, from the trailing edge to the nose. */
  readonly #stations: Cut[];
  /** Distance behind the nose at `u`, as a fraction of the chord. */
  readonly #backAt: (u: number) => number;

  constructor({ surface, airfoil }: DesignSurface, trailingEdge: number) {
    const [root, tip] = surface.sections;
    const isFin = Math.abs(tip.leadingEdge[1] - root.leadingEdge[1]) < 1e-9;
    this.#along = isFin ? [0, 0, 1] : [0, 1, 0];
    const up = cross(this.#along, [-1, 0, 0]);

    const outline = outlineOf(airfoil, 0);
    const parameters = parametersFor(outline);
    this.#knots = knotsFor(parameters);
    // The same parameters for both ends keep a hinge at the same fraction of the chord a straight line.
    const fit = (values: number[]) => controlPoints(parameters, this.#knots, values);
    const section = ({ leadingEdge, chord, incidence }: typeof root): Vec3[] => {
      const [c, s] = [chord * Math.cos(incidence), chord * Math.sin(incidence)];
      const points = outlineOf(airfoil, trailingEdge / chord);
      const heights = fit(points.map(([, height]) => height));
      return fit(points.map(([back]) => back)).map((back, i) =>
        add(add(leadingEdge, [back * c + heights[i] * s, 0, 0]), scale(up, heights[i] * c - back * s)),
      );
    };
    this.#root = section(root);
    this.#tip = section(tip);

    const back = fit(outline.map(([x]) => x)).map((x): Vec3 => [x, 0, 0]);
    this.#backAt = (u) => curveAt(this.#knots, back, u)[0];
    const last = parameters.length - 1;
    const pairs = parameters.slice(0, last / 2 + 1).map((u, i): Cut => [u, parameters[last - i]]);
    this.#stations = pairs.flatMap((pair, i): Cut[] =>
      i === 0 ? [pair] : [[(pairs[i - 1][0] + pair[0]) / 2, (pairs[i - 1][1] + pair[1]) / 2], pair],
    );
  }

  /** The two places at a fraction of the chord. */
  cutAt(fraction: number): Cut {
    const nose = this.#stations[this.#stations.length - 1][0];
    const find = (behind: number, ahead: number) => {
      for (let i = 0; i < 60; i++) {
        const middle = (behind + ahead) / 2;
        if (this.#backAt(middle) > fraction) behind = middle;
        else ahead = middle;
      }
      return (behind + ahead) / 2;
    };
    return [find(0, nose), find(1, nose)];
  }

  #curve(t: number): SectionCurve {
    return { knots: this.#knots, control: this.#root.map((point, i) => lerp(point, this.#tip[i], t)) };
  }

  #point(t: number, u: number): Vec3 {
    return lerp(curveAt(this.#knots, this.#root, u), curveAt(this.#knots, this.#tip, u), t);
  }

  #line([t, u]: readonly [number, number], [toT, toU]: readonly [number, number]): Side {
    return { from: this.#point(t, u), to: this.#point(toT, toU), curve: null, isBackward: false };
  }

  #arc(t: number, from: number, to: number): Side {
    return { from: this.#point(t, from), to: this.#point(t, to), curve: this.#curve(t), isBackward: to < from };
  }

  /**
   * Pairs from the trailing edge or a cut (`behind`) to the nose or a cut (`ahead`). They also go
   * through `via`, a cut of the part next to this one: neighbours need the same points.
   */
  #pairs(behind: Cut | null, ahead: Cut | null, via: Cut | null = null): Cut[] {
    if (via && !behind && !ahead) return [...this.#pairs(null, via), ...this.#pairs(via, null).slice(1)];
    // A station right next to a cut would only make needles.
    const isBetween = ([upper]: Cut) =>
      (!behind || upper > behind[0] + 1e-4) && (!ahead || upper < ahead[0] - 1e-4);
    return [...(behind ? [behind] : []), ...this.#stations.filter(isBetween), ...(ahead ? [ahead] : [])];
  }

  #skin(sides: Side[], strips: { from: number; to: number; path: number[] }[]): Patch {
    const triangles = strips.flatMap(({ from, to, path }) =>
      path.slice(1).flatMap((next, i) =>
        square(this.#point(from, path[i]), this.#point(to, path[i]), this.#point(to, next), this.#point(from, next)),
      ),
    );
    const surface = { kind: 'ruled', degree: DEGREE, knots: this.#knots, root: this.#root, tip: this.#tip, isOutward: true } as const;
    return { surface, sides, triangles };
  }

  /** Closes the airfoil from its upper to its lower side, seen from behind or from the front. */
  #wall({ from, to }: { from: number; to: number }, [upper, lower]: Cut, faces: 'back' | 'front'): Patch {
    const around = [[to, upper], [from, upper], [from, lower], [to, lower]] as const;
    const corners = faces === 'back' ? around : [around[1], around[0], around[3], around[2]];
    const [a, b, c, d] = corners.map(([t, u]) => this.#point(t, u));
    const normal = unit(cross(sub(c, a), sub(d, b)));
    const isFlat = Math.abs(dot(normal, sub(b, a))) < 1e-9;
    const at = (t: number) => [this.#point(t, upper), this.#point(t, lower)];
    return {
      surface: isFlat
        ? { kind: 'plane', normal }
        : { kind: 'ruled', degree: 1, knots: [0, 0, 1, 1], root: at(from), tip: at(to), isOutward: faces === 'front' },
      sides: corners.map((corner, i) => this.#line(corner, corners[(i + 1) % 4])),
      triangles: square(a, b, c, d),
    };
  }

  /** A flat end between two cuts. Null stands for the trailing edge or the nose. */
  #end(t: number, behind: Cut | null, ahead: Cut | null, faces: 'out' | 'in', via: Cut | null = null): Patch {
    const [upper, lower] = behind ?? WHOLE;
    const sides = ahead
      ? [this.#arc(t, upper, ahead[0]), this.#line([t, ahead[0]], [t, ahead[1]]), this.#arc(t, ahead[1], lower)]
      : [this.#arc(t, upper, lower)];
    sides.push(this.#line([t, lower], [t, upper]));
    const pairs = this.#pairs(behind, ahead, via).map((pair) => pair.map((u) => this.#point(t, u)));
    const triangles = pairs.slice(1).flatMap(([top, bottom], i) => square(pairs[i][0], top, bottom, pairs[i][1]));
    const patch: Patch = { surface: { kind: 'plane', normal: scale(this.#along, -1) }, sides, triangles };
    return faces === 'in' ? patch : turnAround(patch, this.#along);
  }

  /** The surface without the parts behind the cut. */
  fixed(spans: Span[], cut: Cut | null, hasRootEnd: boolean): Patch[] {
    const cutOf = (span: Span) => (span.isCut ? cut : null);
    const edgeOf = (span: Span) => cutOf(span) ?? WHOLE;
    const patches: Patch[] = [];
    const sides: Side[] = [];
    spans.forEach((span, i) => {
      const [upper] = edgeOf(span);
      sides.push(this.#line([span.from, upper], [span.to, upper]));
      if (i < spans.length - 1) sides.push(this.#arc(span.to, upper, edgeOf(spans[i + 1])[0]));
    });
    sides.push(this.#arc(1, ...edgeOf(spans[spans.length - 1])));
    [...spans].reverse().forEach((span, i, all) => {
      const [, lower] = edgeOf(span);
      sides.push(this.#line([span.to, lower], [span.from, lower]));
      if (i < all.length - 1) sides.push(this.#arc(span.from, lower, edgeOf(all[i + 1])[1]));
    });
    const [first, last] = edgeOf(spans[0]);
    sides.push(this.#arc(0, last, first));

    const strips = spans.map((span) => {
      const pairs = this.#pairs(cutOf(span), null, cut);
      return { ...span, path: [...pairs.map(([upper]) => upper), ...pairs.slice(0, -1).reverse().map(([, lower]) => lower)] };
    });
    patches.push(this.#skin(sides, strips), ...spans.map((span) => this.#wall(span, edgeOf(span), 'back')));
    spans.slice(1).forEach((span, i) => {
      patches.push(this.#end(span.from, null, cut, spans[i].isCut ? 'in' : 'out'));
    });
    if (hasRootEnd) patches.push(this.#end(0, cutOf(spans[0]), null, 'in', cut));
    patches.push(this.#end(1, cutOf(spans[spans.length - 1]), null, 'out', cut));
    return patches;
  }

  /** The part behind the cut. */
  moving(from: number, to: number, cut: Cut, hasRootEnd: boolean): Patch[] {
    const pairs = this.#pairs(null, cut);
    const skin = (low: number, high: number, path: number[]) =>
      this.#skin(
        [this.#line([from, low], [to, low]), this.#arc(to, low, high), this.#line([to, high], [from, high]), this.#arc(from, high, low)],
        [{ from, to, path }],
      );
    return [
      skin(0, cut[0], pairs.map(([upper]) => upper)),
      skin(cut[1], 1, [...pairs].reverse().map(([, lower]) => lower)),
      this.#wall({ from, to }, WHOLE, 'back'),
      this.#wall({ from, to }, cut, 'front'),
      ...(hasRootEnd ? [this.#end(from, null, cut, 'in')] : []),
      this.#end(to, null, cut, 'out'),
    ];
  }
}

/**
 * The airfoil from the upper trailing edge around the nose to the lower one, chord 1. A trailing
 * edge thinner than `thickness` opens up. It grows with the cube of the distance from the nose,
 * so the front stays as it is.
 */
export function outlineOf(airfoil: AirfoilId, thickness: number): [back: number, height: number][] {
  const { x, upper, lower } = contourOf(airfoil);
  const last = x.length - 1;
  const missing = Math.max(0, thickness - (upper[last] - lower[last])) / 2;
  return [
    ...x.map((back, i): [number, number] => [back, upper[i] + missing * back ** 3]).reverse(),
    ...x.slice(1).map((back, i): [number, number] => [back, lower[i + 1] - missing * back ** 3]),
  ];
}

/** Two triangles, without those that have no area. */
const square = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): Triangle[] =>
  ([[a, b, c], [a, c, d]] as const).filter(([p, q, r]) => norm(cross(sub(q, p), sub(r, p))) > 1e-14);

const reversed = ({ from, to, curve, isBackward }: Side): Side => ({ from: to, to: from, curve, isBackward: curve ? !isBackward : false });

/** The same flat face seen from the other side. */
const turnAround = ({ sides, triangles }: Patch, normal: Vec3): Patch => ({
  surface: { kind: 'plane', normal },
  sides: sides.map(reversed).reverse(),
  triangles: triangles.map(([a, b, c]) => [a, c, b]),
});

const mirror = ([x, y, z]: Vec3): Vec3 => [x, 0 - y, z];

function mirrorPatch({ surface, sides, triangles }: Patch): Patch {
  const flip = (side: Side): Side => ({
    ...side,
    from: mirror(side.from),
    to: mirror(side.to),
    curve: side.curve && { ...side.curve, control: side.curve.control.map(mirror) },
  });
  return {
    surface:
      surface.kind === 'plane'
        ? { kind: 'plane', normal: mirror(surface.normal) }
        : { ...surface, root: surface.root.map(mirror), tip: surface.tip.map(mirror), isOutward: !surface.isOutward },
    // A mirror turns the direction around, too.
    sides: sides.map(flip).map(reversed).reverse(),
    triangles: triangles.map(([a, b, c]) => [mirror(a), mirror(c), mirror(b)]),
  };
}

/** Closer points than this are one [m]. */
const SAME = 1e-8;

/** Joins faces along their common edges. In a closed body every edge has two faces, one on each side. */
function weld(name: string, patches: Patch[], isControl: boolean): Body {
  const vertices: Vec3[] = [];
  const edges: Edge[] = [];
  const uses = new Map<number, number>();
  const vertexAt = (point: Vec3) => {
    const known = vertices.findIndex((vertex) => norm(sub(vertex, point)) < SAME);
    return known >= 0 ? known : vertices.push(point) - 1;
  };
  const faces = patches.map(({ surface, sides, triangles }): Face => ({
    surface,
    triangles,
    loop: sides.map(({ from, to, curve, isBackward }) => {
      const [start, end] = (isBackward ? [to, from] : [from, to]).map(vertexAt);
      const isSame = (edge: Edge) => (edge.curve === null) === (curve === null) && edge.start === start && edge.end === end;
      const isOpposite = (edge: Edge) => !edge.curve && !curve && edge.start === end && edge.end === start;
      let edge = edges.findIndex((known) => isSame(known) || isOpposite(known));
      if (edge < 0) edge = edges.push({ start, end, curve }) - 1;
      const isForward = isBackward ? false : isSame(edges[edge]);
      uses.set(edge, (uses.get(edge) ?? 0) + (isForward ? 1 : 100));
      return { edge, isForward };
    }),
  }));
  if ([...uses.values()].some((count) => count !== 101)) throw new Error(`${name} is not a closed body`);
  return { name, isControl, vertices, edges, faces };
}
