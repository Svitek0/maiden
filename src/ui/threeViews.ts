import type { Section } from '../core/airplane.ts';
import type { Design } from '../core/design.ts';
import { designSurfaces, FIN, fuselageSize, TAIL, WING } from '../core/designModel.ts';
import { outlineOf } from '../core/solids.ts';
import { mToMm } from '../core/units.ts';
import { lerp, type Vec3 } from '../core/vec3.ts';
import { label, path, type Point, svg, tag } from './svg.ts';

// Front, top and side view with dimensions, all at one scale. One unit of the drawing is a millimetre of paper.

/** Scales that people use, so that a ruler on the paper gives round numbers. */
const SCALES = [1, 2, 2.5, 4, 5, 7.5, 8, 10, 12.5, 15, 20, 25, 30, 40, 50, 75, 100];
const TEXT = 2.6;
/** Room between the views and around them, for dimensions. */
const GAP = 9;
/** Three gaps between the views and the last dimension below them. */
const SPARE = 3 * GAP + 5;
const SIDE = { left: 8, right: 6 };

interface Shape {
  points: Vec3[];
  kind: 'part' | 'hinge' | 'equipment';
}

export interface ThreeViews {
  drawing: string;
  /** 10 means 1:10. */
  scale: number;
}

export function threeViews(design: Design, centerOfGravity: Vec3, width: number, height: number): ThreeViews {
  const { top, side, front } = shapesOf(design);
  const all = [...top, ...side, ...front].flatMap(({ points }) => points);
  const range = (axis: number) => [Math.min(...all.map((p) => p[axis])), Math.max(...all.map((p) => p[axis]))] as const;
  const [[frontX, backX], [leftY, rightY], [lowZ, highZ]] = [range(0), range(1), range(2)];
  const [length, span, tall] = [backX - frontX, rightY - leftY, highZ - lowZ].map(mToMm);

  // Two views are as tall as the airplane, the third one as long. Between them are dimensions.
  const fits = (scale: number) =>
    (2 * tall + length) / scale + SPARE <= height && Math.max(span, length) / scale + SIDE.left + SIDE.right <= width;
  const scale = SCALES.find(fits) ?? Math.ceil(Math.max((2 * tall + length) / (height - SPARE), Math.max(span, length) / (width - SIDE.left - SIDE.right)));
  const size = (meters: number) => mToMm(meters) / scale;

  const middle = SIDE.left + (width - SIDE.left - SIDE.right) / 2;
  const frontBottom = size(highZ - lowZ);
  const topStart = frontBottom + GAP;
  const sideTop = topStart + size(backX - frontX) + 2 * GAP;
  const noseX = middle - size(backX - frontX) / 2;
  const onFront = ([, y, z]: Vec3): Point => [middle - size(y), frontBottom - size(z - lowZ)];
  const onTop = ([x, y]: Vec3): Point => [middle + size(y), topStart + size(x - frontX)];
  const onSide = ([x, , z]: Vec3): Point => [noseX + size(x - frontX), sideTop + size(highZ - z)];

  const draw = (shapes: Shape[], at: (point: Vec3) => Point) =>
    shapes.map(({ points, kind }) =>
      tag('path', {
        d: path(points.map(at), kind !== 'hinge'),
        'stroke-width': { part: 0.3, hinge: 0.15, equipment: 0.15 }[kind],
        'stroke-linejoin': 'round',
        ...(kind === 'equipment' ? { 'stroke-dasharray': '0.9 0.6' } : {}),
        style: `stroke:var(--ink);fill:${kind === 'part' ? 'var(--sheet)' : 'none'}`,
      }),
    );

  const { wing, tail } = design;
  const wingTips = [-1, 1].map((half) => onTop([0, (half * wing.span) / 2, 0])[0]);
  const spanY = topStart + size(backX - frontX) + 4;
  const [cgX, cgZ] = onSide(centerOfGravity);
  const wingX = onSide([0, 0, 0])[0];
  const belowSide = sideTop + size(highZ - lowZ) + 4;
  const right = middle + size(rightY) + 4;
  const drawing = svg(
    width,
    height,
    `${design.name} from the front, from above and from the left`,
    tag(
      'g',
      { 'font-family': 'system-ui, sans-serif', 'font-size': TEXT, 'text-anchor': 'middle', style: 'fill:var(--ink)' },
      ...draw(front, onFront),
      ...draw(top, onTop),
      ...draw(side, onSide),
      cross(onTop(centerOfGravity)),
      balance([cgX, cgZ]),
      across(wingTips[0], wingTips[1], spanY, mm(wing.span)),
      down(topStart, topStart + size(backX - frontX), middle - size(rightY) - 4, mm(backX - frontX)),
      ...(tail ? [down(onTop([0, 0, 0])[1], onTop([tail.x, 0, 0])[1], right, mm(tail.x))] : []),
      across(wingX, cgX, belowSide, `CG ${mm(centerOfGravity[0])}`),
    ),
  );
  return { drawing, scale };
}

const mm = (meters: number) => mToMm(meters).toFixed(0);

const thin = { fill: 'none', 'stroke-width': 0.13, style: 'stroke:var(--quiet)' };
/** End of a dimension: a short slanted line, as builders draw it. */
const tick = ([x, y]: Point) => path([[x - 0.7, y + 0.7], [x + 0.7, y - 0.7]]);

/** Dimension along a horizontal line. A short one has its number next to it. */
function across(from: number, to: number, y: number, text: string): string {
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  const isShort = high - low < text.length * TEXT * 0.6 + 1;
  const place = isShort ? label(text, high + 1.5, y + 0.9, { 'text-anchor': 'start' }) : label(text, (low + high) / 2, y - 0.8);
  return tag('path', { d: path([[low, y], [high, y]]) + tick([low, y]) + tick([high, y]), ...thin }) + place;
}

/** The same along a vertical line, read from the right. */
function down(from: number, to: number, x: number, text: string): string {
  const middle = (from + to) / 2;
  return (
    tag('path', { d: path([[x, from], [x, to]]) + tick([x, from]) + tick([x, to]), ...thin }) +
    label(text, x - 0.8, middle, { transform: `rotate(-90 ${x - 0.8} ${middle})` })
  );
}

const cross = ([x, y]: Point): string => tag('path', { d: path([[x - 2, y], [x + 2, y]]) + path([[x, y - 2], [x, y + 2]]), ...thin });

/** The usual sign of the center of gravity. */
function balance([x, y]: Point): string {
  const r = 1.3;
  const quarter = (dx: number, dy: number) => `M${x} ${y}L${x + dx * r} ${y}A${r} ${r} 0 0 ${dx * dy > 0 ? 1 : 0} ${x} ${y + dy * r}Z`;
  return (
    tag('circle', { cx: x, cy: y, r, 'stroke-width': 0.2, style: 'fill:var(--sheet);stroke:var(--ink)' }) +
    tag('path', { d: quarter(1, -1) + quarter(-1, 1), style: 'fill:var(--ink)' })
  );
}

/** Outlines of every part, those further from the eye first. */
function shapesOf(design: Design): Record<'top' | 'side' | 'front', Shape[]> {
  const { fuselage, parts } = design;
  const stations = Array.from({ length: 41 }, (_, i) => i / 40);
  const body = (at: (x: number, size: number) => Vec3): Shape => ({
    kind: 'part',
    points: [
      ...stations.map((t) => at(fuselage.x + t * fuselage.length, fuselageSize(t) / 2)),
      ...[...stations].reverse().map((t) => at(fuselage.x + t * fuselage.length, -fuselageSize(t) / 2)),
    ],
  });
  const boxes = (corner: (x: number, side: number, part: Design['parts'][number]) => Vec3): Shape[] =>
    parts.map((part) => ({
      kind: 'equipment',
      points: ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, side]) => corner(part.position[0] + (x * part.size[0]) / 2, side / 2, part)),
    }));
  const turn = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12);
  const rounded = (value: number) => Math.sign(value) * Math.abs(value) ** 0.7;

  const surfaces = designSurfaces(design).map(({ surface, airfoil }) => {
    const [root, tip] = surface.sections;
    const outline = outlineOf(airfoil, 0);
    const thickest = Math.max(...outline.map(([, height]) => height));
    const thinnest = Math.min(...outline.map(([, height]) => height));
    const isUpright = surface.name === FIN;
    const place = ({ leadingEdge: [x, y, z], chord, incidence }: Section, back: number, height: number): Vec3 => {
      const along = chord * (back * Math.cos(incidence) + height * Math.sin(incidence));
      const up = chord * (height * Math.cos(incidence) - back * Math.sin(incidence));
      return isUpright ? [x + along, y + up, z] : [x + along, y, z + up];
    };
    const control = surface.controls?.[0];
    const isTurning = control !== undefined && control.hinge > 0.02;
    const at = (t: number, back: number) => lerp(place(root, back, 0), place(tip, back, 0), t);
    const plan: Shape[] = [
      { kind: 'part', points: [place(root, 0, 0), place(tip, 0, 0), place(tip, 1, 0), place(root, 1, 0)] },
      ...(isTurning
        ? [{ kind: 'hinge' as const, points: [at(control.from, 1), at(control.from, control.hinge), at(control.to, control.hinge), at(control.to, 1)] }]
        : []),
    ];
    const face: Shape = {
      kind: 'part',
      points: [place(root, 0.3, thickest), place(tip, 0.3, thickest), place(tip, 0.3, thinnest), place(root, 0.3, thinnest)],
    };
    const profile = (section: Section): Shape => ({ kind: 'part', points: outline.map(([back, height]) => place(section, back, height)) });
    // With dihedral the tip is higher than the root and the skin between them shows from the side.
    const between: Shape = { kind: 'part', points: around([...profile(root).points, ...profile(tip).points]) };
    const both = (shapes: Shape[]) => (surface.mirrored ? [...shapes, ...shapes.map(mirrored)] : shapes);
    return { name: surface.name, plan: both(plan), face: both([face]), profiles: [profile(root), profile(tip)], silhouette: [between, profile(tip)] };
  });
  const pick = (name: string) => surfaces.filter((surface) => surface.name === name);
  const [wings, tails, fins] = [pick(WING), pick(TAIL), pick(FIN)];
  const shell = body((x, size) => [x, size * fuselage.width, fuselage.z]);
  // The higher part of the airplane covers the lower one.
  const flat = [...wings, ...tails].flatMap(({ plan }) => plan);
  const isLowWing = fuselage.z > 0;
  const isOnTips = design.fin?.place === 'wingtips';
  const upright = fins.flatMap(({ plan }) => plan.filter(({ points }) => points.every(([, y]) => y >= 0)));

  return {
    top: [
      ...(isLowWing ? [...flat, shell] : [shell, ...flat]),
      ...fins.flatMap(({ profiles }) => (isOnTips ? [...profiles, ...profiles.map(mirrored)] : profiles)),
      ...boxes((x, side, part) => [x, part.position[1] + side * part.size[1], 0]),
    ],
    side: [
      ...(isOnTips ? [] : upright),
      body((x, size) => [x, 0, fuselage.z + size * fuselage.height]),
      ...[...tails, ...wings].flatMap(({ silhouette }) => silhouette),
      ...(isOnTips ? upright : []),
      ...boxes((x, side, part) => [x, 0, part.position[2] + side * part.size[2]]),
    ],
    front: [
      ...fins.flatMap(({ face }) => face),
      ...tails.flatMap(({ face }) => face),
      ...wings.flatMap(({ face }) => face),
      {
        kind: 'part',
        points: turn.map((angle) => [
          fuselage.x,
          (rounded(Math.cos(angle)) * fuselage.width) / 2,
          fuselage.z + (rounded(Math.sin(angle)) * fuselage.height) / 2,
        ]),
      },
    ],
  };
}

const mirrored = ({ points, kind }: Shape): Shape => ({ kind, points: points.map(([x, y, z]): Vec3 => [x, 0 - y, z]) });

/** Convex outline of points seen from the side (Andrew's monotone chain). */
function around(points: Vec3[]): Vec3[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  const half = (ordered: Vec3[]) => {
    const chain: Vec3[] = [];
    for (const point of ordered) {
      while (chain.length > 1) {
        const [a, b] = chain.slice(-2);
        if ((b[0] - a[0]) * (point[2] - a[2]) - (b[2] - a[2]) * (point[0] - a[0]) > 0) break;
        chain.pop();
      }
      chain.push(point);
    }
    return chain.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}
