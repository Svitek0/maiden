import { Box3, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { type SolidOptions, solidsOf } from '../core/solids.ts';
import { flyingWing, templates, trainer } from '../core/templates.ts';
import { cornersOf, framing } from './framing.ts';
import { bodyShape, spotOf } from './solidShapes.ts';

const options: SolidOptions = { wing: true, tail: true, fin: true, areControlsSeparate: true, isHalf: false, gap: 0.001, trailingEdge: 0.0008 };
const only = (part: 'wing' | 'tail' | 'fin'): SolidOptions => ({ ...options, wing: false, tail: false, fin: false, [part]: true });

describe('shape of a body', () => {
  test.each(templates.map((design) => [design.name, design] as const))('%s: every edge has a face on both sides', (_, design) => {
    for (const body of solidsOf(design, options)) {
      const position = bodyShape(body).lines.getAttribute('position');
      const counts = new Map<string, number>();
      const key = (i: number) => [position.getX(i), position.getY(i), position.getZ(i)].map((value) => Math.round(value * 1e6)).join();
      for (let i = 0; i < position.count; i += 2) {
        const side = [key(i), key(i + 1)].sort().join(' ');
        counts.set(side, (counts.get(side) ?? 0) + 1);
      }
      expect(counts.size).toBeGreaterThan(20);
      expect([...counts.values()].every((count) => count === 2)).toBe(true);
    }
  });

  test('has all triangles of the file and a normal in every point', () => {
    const [wing] = solidsOf(trainer, options);
    const { skin } = bodyShape(wing);
    expect(skin.getIndex()!.count).toBe(3 * wing.faces.reduce((sum, { triangles }) => sum + triangles.length, 0));
    const normal = skin.getAttribute('normal');
    for (let i = 0; i < normal.count; i++) expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 3);
  });
});

describe('a close look', () => {
  test('at the gap goes to the outer end of the right aileron, at the hinge', () => {
    const { place } = spotOf(solidsOf(trainer, options), 'gap')!;
    const { span, aileron } = trainer.wing;
    expect(place[1]).toBeCloseTo((aileron!.to * span) / 2 - options.gap, 3);
    expect(place[0]).toBeCloseTo(0.75 * 0.2, 1);
  });

  test('at the trailing edge goes to the tip of the wing, or of what is there', () => {
    expect(spotOf(solidsOf(trainer, options), 'trailingEdge')!.place[1]).toBeCloseTo(trainer.wing.span / 2, 3);
    const tail = trainer.tail!;
    const [x, y] = spotOf(solidsOf(trainer, only('tail')), 'trailingEdge')!.place;
    expect(y).toBeCloseTo(tail.span / 2, 3);
    expect(x).toBeGreaterThan(tail.x + 0.9 * tail.tipChord);
    const fin = spotOf(solidsOf(trainer, only('fin')), 'trailingEdge')!.place;
    expect(fin[2]).toBeCloseTo(trainer.fin!.z + trainer.fin!.height, 3);
  });

  test('has nowhere to go without bodies, and no gap without controls', () => {
    expect(spotOf([], 'gap')).toBeNull();
    const whole = solidsOf(flyingWing, { ...options, areControlsSeparate: false });
    expect(spotOf(whole, 'gap')).toEqual(spotOf(whole, 'trailingEdge'));
  });
});

test.each([[1, 0.5, 0.85], [0.001, 0, 1], [0, 1, 0.02]])('the camera from %s, %s, %s sees everything and wastes no room', (...from) => {
  const camera = new PerspectiveCamera(30, 1.6, 0.01, 100);
  camera.up.set(0, 0, 1);
  const points = cornersOf(new Box3(new Vector3(-0.2, -0.7, -0.1), new Vector3(0.9, 0.7, 0.2)));
  const { position, target } = framing(points, new Vector3(...from), camera);
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const seen = points.map((point) => point.clone().project(camera));
  const reach = Math.max(...seen.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]));
  expect(reach).toBeLessThan(1);
  expect(reach).toBeGreaterThan(0.75);
});
