import { type Design, LIMITS } from '../core/design.ts';
import { wingTip } from '../core/designModel.ts';
import { degToRad, mToMm, mmToM, radToDeg } from '../core/units.ts';
import type { Vec3 } from '../core/vec3.ts';

// Points in the 3D view that can be dragged, and what dragging them does to the design.

export interface Handle {
  id: string;
  /** Directions in which it moves: along the airplane, or anywhere in the horizontal plane. */
  axes: 'x' | 'xy';
  /** Null when this airplane has no such part. */
  position(design: Design): Vec3 | null;
  move(design: Design, to: Vec3): Design;
  /** Shown next to the pointer. */
  label(design: Design): string;
}

type Range = readonly [min: number, max: number];
const clamp = (value: number, [min, max]: Range) => Math.min(max, Math.max(min, value));
/** Whole millimeters and tenths of a degree, so that dragging does not leave odd numbers. */
const length = (value: number, range: Range) => clamp(mmToM(Math.round(mToMm(value))), range);
const angle = (value: number, range: Range) => clamp(degToRad(Math.round(radToDeg(value) * 10) / 10), range);
const mm = (value: number) => `${Math.round(mToMm(value))} mm`;

export const handles: readonly Handle[] = [
  {
    id: 'wing-tip',
    axes: 'xy',
    position: ({ wing }) => wingTip(wing),
    move(design, [x, y]) {
      const span = length(2 * y, LIMITS.wing.span);
      const sweep = angle(Math.atan2(x, span / 2), LIMITS.wing.sweep);
      return { ...design, wing: { ...design.wing, span, sweep } };
    },
    label: ({ wing }) => `Span ${mm(wing.span)}, sweep ${radToDeg(wing.sweep).toFixed(1)}°`,
  },
  {
    id: 'tip-chord',
    axes: 'x',
    position({ wing }) {
      const [x, y, z] = wingTip(wing);
      return [x + wing.tipChord, y, z];
    },
    move(design, [x]) {
      const tipChord = length(x - wingTip(design.wing)[0], LIMITS.wing.tipChord);
      return { ...design, wing: { ...design.wing, tipChord } };
    },
    label: ({ wing }) => `Tip chord ${mm(wing.tipChord)}`,
  },
  {
    id: 'root-chord',
    axes: 'x',
    position: ({ wing }) => [wing.rootChord, 0, 0],
    move: (design, [x]) => ({
      ...design,
      wing: { ...design.wing, rootChord: length(x, LIMITS.wing.rootChord) },
    }),
    label: ({ wing }) => `Root chord ${mm(wing.rootChord)}`,
  },
  {
    // The fin and the end of the fuselage go with the tail, otherwise it would fly alone.
    id: 'tail',
    axes: 'x',
    position: ({ tail }) => tail && [tail.x, 0, tail.z],
    move(design, [to]) {
      const { tail, fin, fuselage } = design;
      if (!tail) return design;
      const longest = length(fuselage.length + to - tail.x, LIMITS.fuselage.length);
      const x = length(tail.x + longest - fuselage.length, LIMITS.tail.x);
      const shift = x - tail.x;
      return {
        ...design,
        tail: { ...tail, x },
        fin: fin?.place === 'fuselage' ? { ...fin, x: length(fin.x + shift, LIMITS.fin.x) } : fin,
        fuselage: { ...fuselage, length: length(fuselage.length + shift, LIMITS.fuselage.length) },
      };
    },
    label: ({ tail }) => (tail ? `Tail ${mm(tail.x)} behind the wing leading edge` : ''),
  },
  {
    id: 'battery',
    axes: 'x',
    position: ({ parts }) => parts.find(({ kind }) => kind === 'battery')?.position ?? null,
    move(design, [x]) {
      const index = design.parts.findIndex(({ kind }) => kind === 'battery');
      const parts = design.parts.map((part, i) => {
        const [, y, z] = part.position;
        return i === index ? { ...part, position: [length(x, LIMITS.part.position), y, z] as const } : part;
      });
      return { ...design, parts };
    },
    label(design) {
      const position = this.position(design);
      return position ? `Battery at ${mm(position[0])}` : '';
    },
  },
];

/**
 * Point of the line through `point` along x that is closest to a ray from the camera.
 * Null when the camera looks along the line and every point is equally good.
 */
export function closestAlongX(point: Vec3, origin: Vec3, direction: Vec3): number | null {
  // The connecting line is perpendicular to both. With the axis (1, 0, 0) that leaves
  // two equations for the distances along the axis and along the ray.
  const [dx, dy, dz] = direction;
  const across = dy * dy + dz * dz;
  if (across < 1e-4 * (dx * dx + across)) return null;
  const ray = ((point[1] - origin[1]) * dy + (point[2] - origin[2]) * dz) / across;
  return origin[0] + ray * dx;
}

/** Where the ray hits the horizontal plane at height z. Null when it runs almost along it. */
export function onHorizontalPlane(z: number, origin: Vec3, direction: Vec3): Vec3 | null {
  const [dx, dy, dz] = direction;
  if (Math.abs(dz) < 0.03 * Math.hypot(dx, dy, dz)) return null;
  const ray = (z - origin[2]) / dz;
  return ray > 0 ? [origin[0] + ray * dx, origin[1] + ray * dy, z] : null;
}
