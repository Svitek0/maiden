import { describe, expect, test } from 'vitest';
import { contourOf, datFile } from './airfoils.ts';
import { type SolidOptions, solidsOf, volumeOf } from './solids.ts';
import { stepFile, text } from './step.ts';
import { stlFile } from './stl.ts';
import { templates, trainer } from './templates.ts';
import { cross, dot, lerp, norm, sub, unit, type Vec3 } from './vec3.ts';

const options: SolidOptions = {
  wing: true,
  tail: true,
  fin: true,
  areControlsSeparate: true,
  isHalf: false,
  gap: 0.001,
  trailingEdge: 0.0008,
};
const NOON = new Date('2026-01-02T12:00:00Z');

// A reader written only from the description of the format. It shares nothing with the writer, so
// it finds edges that leave their faces or faces that look inside.

type Value = string | number | Ref | Value[];
class Ref {
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
}
interface Entity {
  type: string;
  values: Value[];
}

function parse(file: string): Map<number, Entity> {
  const entities = new Map<number, Entity>();
  const data = file.slice(file.indexOf('DATA;') + 5, file.lastIndexOf('ENDSEC;'));
  for (const [, id, record] of data.matchAll(/#(\d+)=((?:'(?:[^']|'')*'|[^;'])*);/g)) {
    const simple = /^([A-Z0-9_]+)(\(.*\))$/s.exec(record);
    if (!simple) continue; // units, which are several records in one
    const tokens = [...simple[2].matchAll(/'(?:[^']|'')*'|#\d+|[(),]|[^(),]+/g)].map(([token]) => token);
    let at = 0;
    const read = (): Value => {
      const token = tokens[at++];
      if (token === '(') {
        const items: Value[] = [];
        while (tokens[at] !== ')') {
          if (tokens[at] === ',') at++;
          else items.push(read());
        }
        at++;
        return items;
      }
      if (token.startsWith('#')) return new Ref(Number(token.slice(1)));
      return /^-?\d/.test(token) ? Number(token) : token;
    };
    entities.set(Number(id), { type: simple[1], values: read() as Value[] });
  }
  return entities;
}

/** The recursive definition of a B-spline, slow and simple. */
function basis(knots: number[], degree: number, i: number, u: number): number {
  if (degree === 0) return (knots[i] <= u && u < knots[i + 1]) || (u === 1 && knots[i] < 1 && knots[i + 1] === 1) ? 1 : 0;
  const part = (up: number, down: number) => (down === 0 ? 0 : up / down);
  return (
    part(u - knots[i], knots[i + degree] - knots[i]) * basis(knots, degree - 1, i, u) +
    part(knots[i + degree + 1] - u, knots[i + degree + 1] - knots[i + 1]) * basis(knots, degree - 1, i + 1, u)
  );
}

interface Curve {
  at(u: number): Vec3;
  /** Place on the curve closest to a point. */
  find(point: Vec3): number;
}

function splineCurve(control: Vec3[], counts: number[], values: number[], degree: number): Curve {
  const knots = values.flatMap((value, i) => new Array<number>(counts[i]).fill(value));
  expect(knots.length).toBe(control.length + degree + 1);
  const at = (u: number): Vec3 => {
    const sum: [number, number, number] = [0, 0, 0];
    control.forEach((point, i) => {
      const weight = basis(knots, degree, i, u);
      if (weight !== 0) for (let axis = 0; axis < 3; axis++) sum[axis] += weight * point[axis];
    });
    return sum;
  };
  const coarse = Array.from({ length: 161 }, (_, i) => at(i / 160));
  const find = (point: Vec3) => {
    const distances = coarse.map((other) => norm(sub(other, point)));
    let best = distances.indexOf(Math.min(...distances)) / 160;
    for (let step = 1 / 160; step > 1e-9; step /= 2) {
      const near = [best - step, best, best + step].map((u) => Math.min(1, Math.max(0, u)));
      const far = near.map((u) => norm(sub(at(u), point)));
      best = near[far.indexOf(Math.min(...far))];
    }
    return best;
  };
  return { at, find };
}

/** [mm] */
const CLOSE = 1e-4;

function check(file: string): { name: string; faces: number }[] {
  const entities = parse(file);
  const get = (value: Value, type?: string): Entity => {
    const entity = entities.get((value as Ref).id)!;
    if (type) expect(entity.type).toBe(type);
    return entity;
  };
  const point = (value: Value) => get(value, 'CARTESIAN_POINT').values[1] as unknown as Vec3;
  const vector = (value: Value) => get(value, 'DIRECTION').values[1] as unknown as Vec3;
  const vertex = (value: Value) => point(get(value, 'VERTEX_POINT').values[1]);

  const curveOf = (value: Value): Curve => {
    const { type, values } = get(value);
    if (type === 'B_SPLINE_CURVE_WITH_KNOTS') {
      return splineCurve((values[2] as Value[]).map(point), values[6] as number[], values[7] as number[], values[1] as number);
    }
    expect(type).toBe('LINE');
    const from = point(values[1]);
    const along = vector(get(values[2], 'VECTOR').values[1]);
    return { at: (u) => lerp(from, [from[0] + along[0], from[1] + along[1], from[2] + along[2]], u), find: (p) => dot(sub(p, from), along) };
  };

  return [...entities.values()]
    .filter(({ type }) => type === 'MANIFOLD_SOLID_BREP')
    .map(({ values: [name, shell] }) => {
      const uses = new Map<number, string[]>();
      const corners: Vec3[] = [];
      const flats: { normal: Vec3; at: Vec3 }[] = [];
      const faces = get(shell, 'CLOSED_SHELL').values[1] as Value[];
      for (const face of faces) {
        const [, bounds, surface, sense] = get(face, 'ADVANCED_FACE').values;
        const loop = get(get((bounds as Value[])[0], 'FACE_OUTER_BOUND').values[1], 'EDGE_LOOP').values[1] as Value[];
        // Walks around the face and collects points of its edges.
        const walk: Vec3[] = [];
        let end: Vec3 | null = null;
        for (const side of loop) {
          const [, , , edge, direction] = get(side, 'ORIENTED_EDGE').values;
          uses.set((edge as Ref).id, [...(uses.get((edge as Ref).id) ?? []), direction as string]);
          const [, start, finish, shape, same] = get(edge, 'EDGE_CURVE').values;
          expect(same).toBe('.T.');
          const curve = curveOf(shape);
          const ends = [vertex(start), vertex(finish)];
          const [low, high] = ends.map((corner) => curve.find(corner));
          expect(high).toBeGreaterThan(low);
          ends.forEach((corner, i) => expect(norm(sub(curve.at([low, high][i]), corner))).toBeLessThan(CLOSE));
          const steps = Array.from({ length: 9 }, (_, i) => curve.at(low + ((high - low) * i) / 8));
          if (direction === '.F.') steps.reverse();
          if (end) expect(norm(sub(steps[0], end))).toBeLessThan(CLOSE);
          end = steps[8];
          walk.push(...steps.slice(0, 8));
          corners.push(...ends);
        }
        expect(norm(sub(walk[0], end!))).toBeLessThan(CLOSE);

        const area = (points: readonly (readonly [number, number])[]) =>
          points.reduce((sum, [x, y], i) => sum + (x * points[(i + 1) % points.length][1] - points[(i + 1) % points.length][0] * y) / 2, 0);
        const { type, values } = get(surface);
        if (type === 'PLANE') {
          const [, at, axis, across] = get(values[1], 'AXIS2_PLACEMENT_3D').values;
          const [origin, normal, x] = [point(at), vector(axis), vector(across)];
          for (const p of walk) expect(Math.abs(dot(sub(p, origin), normal))).toBeLessThan(CLOSE);
          expect(sense).toBe('.T.');
          expect(area(walk.map((p) => [dot(sub(p, origin), x), dot(sub(p, origin), cross(normal, x))]))).toBeGreaterThan(0);
          flats.push({ normal, at: origin });
        } else {
          expect(type).toBe('B_SPLINE_SURFACE_WITH_KNOTS');
          const [root, tip] = (values[3] as Value[][]).map((row) =>
            splineCurve(row.map(point), values[9] as number[], values[11] as number[], values[2] as number),
          );
          const [rootEnd, tipEnd] = [root.at(0), tip.at(0)];
          // Sections of a wing are at the same y all around, those of a fin at the same z.
          const axis = Math.abs(tipEnd[1] - rootEnd[1]) > 1e-6 ? 1 : 2;
          const places = walk.map((p): [number, number] => {
            const t = (p[axis] - rootEnd[axis]) / (tipEnd[axis] - rootEnd[axis]);
            const section = splineCurve(
              (values[3] as Value[][])[0].map((cp, i) => lerp(point(cp), point((values[3] as Value[][])[1][i]), t)),
              values[9] as number[],
              values[11] as number[],
              values[2] as number,
            );
            const u = section.find(p);
            expect(norm(sub(section.at(u), p))).toBeLessThan(CLOSE);
            return [t, u];
          });
          expect(Math.sign(area(places))).toBe(sense === '.T.' ? 1 : -1);
        }
      }
      for (const directions of uses.values()) expect(directions.sort()).toEqual(['.F.', '.T.']);
      // All faces agree with their neighbours, so one that surely looks out decides for all.
      const outermost = (axis: 1 | 2) => flats.filter(({ normal }) => Math.abs(normal[axis]) > 0.999).sort((a, b) => b.at[axis] - a.at[axis])[0];
      const width = (axis: 1 | 2) => Math.max(...corners.map((p) => p[axis])) - Math.min(...corners.map((p) => p[axis]));
      const axis = width(1) > width(2) ? 1 : 2;
      expect(outermost(axis).normal[axis]).toBeGreaterThan(0.999);
      expect(outermost(axis).at[axis]).toBeCloseTo(Math.max(...corners.map((p) => p[axis])), 3);
      return { name: name as string, faces: faces.length };
    });
}

describe('STEP', () => {
  test.each(templates.map((design) => [design.name, design] as const))('%s: every edge lies on both of its faces, all faces look out', (_, design) => {
    const bodies = solidsOf(design, options);
    const found = check(stepFile(design.name, bodies, NOON));
    expect(found).toEqual(bodies.map(({ name, faces }) => ({ name: `'${name}'`, faces: faces.length })));
  });

  test('a swept, twisted half with ailerons to the tip', () => {
    const wing = { ...trainer.wing, sweep: 0.4, twist: -0.08, aileron: { hinge: 0.7, from: 0.4, to: 1 } };
    check(stepFile('x', solidsOf({ ...trainer, wing }, { ...options, isHalf: true }), NOON));
  });

  test('every reference has its record and nothing is not a number', () => {
    const file = stepFile('x', solidsOf(trainer, options), NOON);
    const known = new Set([...file.matchAll(/^#(\d+)=/gm)].map(([, id]) => id));
    for (const [, id] of file.matchAll(/#(\d+)/g)) expect(known.has(id)).toBe(true);
    expect(file).not.toMatch(/NaN|Infinity|undefined/);
    expect(file.length).toBeLessThan(600_000);
  });

  test('names can have any letters', () => {
    expect(text("Bob's")).toBe("'Bob''s'");
    expect(text('Kůň 1')).toBe("'K\\X2\\016F0148\\X0\\ 1'");
  });
});

test('STL has millimetres, normals to the outside and the volume of the bodies', () => {
  const bodies = solidsOf(trainer, options);
  const file = stlFile(bodies);
  const view = new DataView(file.buffer);
  const count = view.getUint32(80, true);
  expect(file.length).toBe(84 + 50 * count);
  let volume = 0;
  let widest = 0;
  for (let i = 0; i < count; i++) {
    const [normal, a, b, c] = [0, 1, 2, 3].map((k): Vec3 => {
      const [x, y, z] = [0, 1, 2].map((axis) => view.getFloat32(84 + 50 * i + 12 * k + 4 * axis, true));
      return [x, y, z];
    });
    volume += dot(a, cross(b, c)) / 6;
    widest = Math.max(widest, Math.abs(a[1]));
    const across = cross(sub(b, a), sub(c, a));
    if (norm(across) > 1e-3) expect(dot(unit(across), normal)).toBeGreaterThan(0.99);
  }
  expect(widest).toBeCloseTo(700, 3);
  expect(volume / (1e9 * bodies.reduce((sum, body) => sum + volumeOf(body), 0))).toBeCloseTo(1, 4);
});

test('an airfoil file goes from the upper trailing edge around the nose', () => {
  const [name, ...rows] = datFile('Clark Y', contourOf('clarky')).trimEnd().split('\n');
  const points = rows.map((row) => row.trim().split(/\s+/).map(Number));
  expect(name).toBe('Clark Y');
  expect(points).toHaveLength(81);
  expect(points[0][0]).toBe(1);
  expect(points[40]).toEqual([0, 0]);
  expect(points[80][0]).toBe(1);
  expect(points[20][1]).toBeGreaterThan(points[60][1]);
});
