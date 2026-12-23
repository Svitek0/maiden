import { describe, expect, test } from 'vitest';
import { contourOf } from './airfoils.ts';
import type { Design } from './design.ts';
import { thicknessOf } from './designModel.ts';
import { type Body, type SolidOptions, solidsOf, volumeOf } from './solids.ts';
import { templates, trainer } from './templates.ts';
import { norm, sub, type Vec3 } from './vec3.ts';

const usual: SolidOptions = {
  wing: true,
  tail: true,
  fin: true,
  areControlsSeparate: true,
  isHalf: false,
  gap: 0.001,
  trailingEdge: 0.0008,
};
const only = (part: 'wing' | 'tail' | 'fin', options: Partial<SolidOptions> = {}): SolidOptions => ({
  ...usual,
  wing: part === 'wing',
  tail: part === 'tail',
  fin: part === 'fin',
  ...options,
});
const withAileron = (from: number, to: number): Design => ({
  ...trainer,
  wing: { ...trainer.wing, aileron: { hinge: 0.75, from, to } },
});

/** Every edge of a triangle has to be there once in each direction. */
function openEdges({ faces }: Body): number {
  const key = (point: Vec3) => point.map((value) => Math.round(value * 1e7) + 0).join();
  const edges = new Map<string, number>();
  for (const [a, b, c] of faces.flatMap(({ triangles }) => triangles)) {
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const [one, other] = [key(from), key(to)];
      const [name, step] = one < other ? [`${one} ${other}`, 1] : [`${other} ${one}`, -1];
      edges.set(name, (edges.get(name) ?? 0) + step);
    }
  }
  return [...edges.values()].filter((sum) => sum !== 0).length;
}

const designs: [string, Design][] = [
  ...templates.map((design): [string, Design] => [design.name, design]),
  ['Ailerons along the whole wing', withAileron(0, 1)],
  ['Ailerons from the middle', withAileron(0, 0.6)],
  ['Ailerons to the tip', withAileron(0.5, 1)],
  ['A wing without ailerons', { ...trainer, wing: { ...trainer.wing, aileron: null } }],
  ['A tail that turns as a whole', { ...trainer, tail: { ...trainer.tail!, hinge: 0 } }],
];

describe.each(designs)('%s', (_, design) => {
  test.each([
    ['separate controls', {}],
    ['controls in one piece', { areControlsSeparate: false }],
    ['the right half', { isHalf: true }],
  ])('%s: closed bodies with their inside inside', (_, options) => {
    const bodies = solidsOf(design, { ...usual, ...options });
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(openEdges(body)).toBe(0);
      expect(volumeOf(body)).toBeGreaterThan(0);
      // Euler: vertices - edges + faces = 2 for a body without holes.
      expect(body.vertices.length - body.edges.length + body.faces.length).toBe(2);
    }
  });
});

test('names say what is what', () => {
  const names = (options: Partial<SolidOptions> = {}, design = trainer) => solidsOf(design, { ...usual, ...options }).map(({ name }) => name);
  expect(names()).toEqual(['Wing', 'Left aileron', 'Right aileron', 'Horizontal tail', 'Elevator', 'Fin', 'Rudder']);
  expect(names({ areControlsSeparate: false })).toEqual(['Wing', 'Horizontal tail', 'Fin']);
  expect(names({ isHalf: true, fin: false })).toEqual(['Wing', 'Right aileron', 'Horizontal tail', 'Right elevator']);
  expect(names({ wing: false }, templates[3])).toEqual(['Left fin', 'Right fin']);
  expect(names({ fin: false }, templates[3])).toEqual(['Wing', 'Left elevon', 'Right elevon']);
});

describe('sizes', () => {
  test('volume of a tapered wing: area of the airfoil times the mean square of the chord', () => {
    const { span, rootChord: a, tipChord: b, airfoil } = trainer.wing;
    const straight = { ...trainer, wing: { ...trainer.wing, incidence: 0, twist: 0 } };
    const [wing] = solidsOf(straight, only('wing', { areControlsSeparate: false, trailingEdge: 0 }));
    const expected = (thicknessOf(airfoil).thickness * span * (a * a + a * b + b * b)) / 3;
    expect(volumeOf(wing) / expected).toBeCloseTo(1, 2);
  });

  test('a gap too wide for a small control still leaves something of it', () => {
    const tiny = { ...trainer, tail: { ...trainer.tail!, rootChord: 0.03, tipChord: 0.02, span: 0.05, hinge: 0.94 } };
    for (const body of solidsOf(tiny, only('tail', { gap: 0.005, trailingEdge: 0.003 }))) {
      expect(openEdges(body)).toBe(0);
      expect(volumeOf(body)).toBeGreaterThan(0);
    }
  });

  test('two halves make the whole', () => {
    const [whole] = solidsOf(trainer, only('wing'));
    const [half] = solidsOf(trainer, only('wing', { isHalf: true }));
    expect(volumeOf(whole) / volumeOf(half)).toBeCloseTo(2, 9);
  });

  test('a cut takes away only the gap', () => {
    // Triangles cut the corners of a twisted surface, more or less by where they begin.
    const straight = { ...trainer, wing: { ...trainer.wing, twist: 0 } };
    const volume = (options: Partial<SolidOptions>) =>
      solidsOf(straight, only('wing', options)).reduce((sum, body) => sum + volumeOf(body), 0);
    const whole = volume({ areControlsSeparate: false });
    expect(volume({ gap: 0 }) / whole).toBeCloseTo(1, 5);

    // One gap along the hinge and one at each end of the aileron, on both halves.
    const { span, rootChord, tipChord, airfoil, aileron } = trainer.wing;
    const { hinge, from, to } = aileron!;
    const { x, upper, lower } = contourOf(airfoil);
    const next = x.findIndex((back) => back > hinge);
    const share = (hinge - x[next - 1]) / (x[next] - x[next - 1]);
    const thickness = [next - 1, next].map((i) => upper[i] - lower[i]);
    const atHinge = thickness[0] + (thickness[1] - thickness[0]) * share;
    let behind = ((1 - share) * (x[next] - x[next - 1]) * (atHinge + thickness[1])) / 2;
    for (let i = next + 1; i < x.length; i++) behind += ((x[i] - x[i - 1]) * (upper[i] + upper[i - 1] - lower[i] - lower[i - 1])) / 2;
    const chord = (t: number) => rootChord + (tipChord - rootChord) * t;
    const mean = chord((from + to) / 2);
    const gap = 0.001;
    // The gap is a fixed part of the chord, so it is a little wider where the wing is.
    const along = ((to - from) * span) / 2 * (atHinge * mean) * (gap * (mean / tipChord));
    const ends = gap * behind * (chord(from) ** 2 + chord(to) ** 2);
    // The thicker trailing edge adds a little to both.
    expect((whole - volume({ gap })) / (2 * (along + ends))).toBeGreaterThan(1);
    expect((whole - volume({ gap })) / (2 * (along + ends))).toBeLessThan(1.07);
  });

  test('the wing stands where the design says', () => {
    const [{ vertices }] = solidsOf(trainer, only('wing', { areControlsSeparate: false }));
    const { span, rootChord, incidence } = trainer.wing;
    const back = (y: number) => Math.max(...vertices.filter((point) => Math.abs(point[1] - y) < 1e-9).map(([x]) => x));
    expect(Math.max(...vertices.map(([, y]) => y))).toBeCloseTo(span / 2, 9);
    expect(Math.min(...vertices.map(([, y]) => y))).toBeCloseTo(-span / 2, 9);
    expect(back(0)).toBeCloseTo(rootChord * Math.cos(incidence), 4);
    // Nose up means that the trailing edge is low.
    expect(Math.min(...vertices.filter(([, y]) => y === 0).map(([, , z]) => z))).toBeLessThan(-rootChord * Math.sin(incidence));
  });

  test('the trailing edge is as thick as asked along the whole span', () => {
    const [{ vertices }] = solidsOf(trainer, only('tail', { areControlsSeparate: false, trailingEdge: 0.0012 }));
    for (const y of [0, trainer.tail!.span / 2]) {
      const [a, b] = vertices.filter((point) => Math.abs(point[1] - y) < 1e-9);
      expect(norm(sub(a, b))).toBeCloseTo(0.0012, 6);
    }
  });

  test('the gap at the hinge is at least as wide as asked', () => {
    const [tail, elevator] = solidsOf(trainer, only('tail', { gap: 0.002 }));
    const at = (body: Body, y: number) => body.vertices.filter((point) => Math.abs(point[1] - y) < 1e-9).map(([x]) => x);
    const { span, rootChord, tipChord, hinge, sweep } = trainer.tail!;
    const widths = [0, span / 2].map((y) => Math.min(...at(elevator, y)) - Math.max(...at(tail, y)));
    expect(widths[1]).toBeCloseTo(0.002, 5);
    expect(widths[0] / widths[1]).toBeCloseTo(rootChord / tipChord, 3);
    // Half of the gap on each side of the hinge.
    const middle = (Math.min(...at(elevator, span / 2)) + Math.max(...at(tail, span / 2))) / 2;
    expect(middle).toBeCloseTo(trainer.tail!.x + (span / 2) * Math.tan(sweep) + hinge * tipChord, 5);
  });
});
