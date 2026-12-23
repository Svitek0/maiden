import { describe, expect, test } from 'vitest';
import type { Design } from '../core/design.ts';
import { analyze } from '../core/performance.ts';
import { flyingWing, templates, trainer } from '../core/templates.ts';
import { tables } from './sheetScreen.ts';
import { threeViews } from './threeViews.ts';

const [WIDTH, HEIGHT] = [114, 116];
const draw = (design: Design) => threeViews(design, analyze(design).centerOfGravity, WIDTH, HEIGHT);

/** Corners of all paths, without the small arcs of the balance sign. */
const pointsOf = (drawing: string) =>
  [...drawing.matchAll(/ d="([^"]*)"/g)]
    .filter(([, d]) => !d.includes('A'))
    .flatMap(([, d]) => [...d.matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)]));

describe('three views', () => {
  const small = { ...trainer, wing: { ...trainer.wing, span: 0.5 } };
  const large = { ...trainer, wing: { ...trainer.wing, span: 4 } };
  test.each([...templates, small, large].map((design) => [design.name, design.wing.span, design] as const))(
    '%s with a span of %s m fits on its place',
    (_, __, design) => {
      const points = pointsOf(draw(design).drawing);
      expect(points.length).toBeGreaterThan(100);
      for (const [x, y] of points) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(WIDTH);
        expect(y).toBeGreaterThanOrEqual(-0.01);
        expect(y).toBeLessThanOrEqual(HEIGHT);
      }
    },
  );

  test('a ruler on the paper gives the real span', () => {
    const { drawing, scale } = draw(trainer);
    expect(scale).toBe(20);
    // The line of the dimension is the only level one that long.
    const level = [...drawing.matchAll(/ d="M(-?[\d.]+)[ ,](-?[\d.]+)L(-?[\d.]+)[ ,](-?[\d.]+)M/g)].filter(([, , y, , end]) => y === end);
    const lengths = level.map(([, from, , to]) => (Number(to) - Number(from)) * scale);
    expect(Math.max(...lengths)).toBeCloseTo(1400, 0);
  });

  test('has the span, the arm of the tail and the center of gravity', () => {
    const { drawing } = draw(trainer);
    for (const text of ['>1400<', '>700<', '>CG 83<']) expect(drawing).toContain(text);
  });
});

test('tables name only what the airplane has', () => {
  const titles = (design: Design) => {
    const { beside, below } = tables(design, analyze(design));
    return [...beside, ...below].map(({ title }) => title);
  };
  expect(titles(trainer)).toEqual(['Wing', 'Horizontal tail', 'Fin', 'Balance and flight', 'Equipment, from the wing root', 'Full stick in the simulator']);
  expect(titles(flyingWing)).toEqual(['Wing', 'Fins on the wing tips', 'Balance and flight', 'Equipment, from the wing root', 'Full stick in the simulator']);
});
