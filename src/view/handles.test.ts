import { describe, expect, test } from 'vitest';
import { type Design, LIMITS, parseDesign, serializeDesign } from '../core/design.ts';
import { flyingWing, templates, trainer } from '../core/templates.ts';
import { degToRad, radToDeg } from '../core/units.ts';
import type { Vec3 } from '../core/vec3.ts';
import { closestAlongX, type Handle, handles, onHorizontalPlane } from './handles.ts';

const handle = (id: string): Handle => handles.find((candidate) => candidate.id === id)!;
const drag = (id: string, design: Design, [dx, dy]: [number, number]): Design => {
  const [x, y, z] = handle(id).position(design)!;
  return handle(id).move(design, [x + dx, y + dy, z]);
};

describe('handles', () => {
  test('a handle ends up where it was dragged', () => {
    for (const design of templates) {
      for (const { id, axes, position } of handles) {
        const before = position(design);
        if (!before) continue;
        const [dx, dy] = [0.02, axes === 'xy' ? -0.03 : 0];
        const after = position(drag(id, design, [dx, dy]))!;
        expect(after[0], `${design.name} ${id}`).toBeCloseTo(before[0] + dx, 2);
        expect(after[1]).toBeCloseTo(before[1] + dy, 2);
      }
    }
  });

  test('the wing tip changes span and sweep, nothing else', () => {
    const { wing, ...rest } = handle('wing-tip').move(trainer, [0.1, 0.8, 0]);
    expect(wing.span).toBeCloseTo(1.6, 12);
    expect(radToDeg(wing.sweep)).toBeCloseTo(7.1, 9);
    expect({ ...rest, wing: { ...wing, span: 1.4, sweep: 0 } }).toEqual(trainer);
  });

  test('the tail takes the fin and the end of the fuselage along', () => {
    const { tail, fin, fuselage } = drag('tail', trainer, [0.05, 0]);
    expect(tail!.x - trainer.tail!.x).toBeCloseTo(0.05, 12);
    expect(fin!.x - trainer.fin!.x).toBeCloseTo(0.05, 12);
    expect(fuselage.length - trainer.fuselage.length).toBeCloseTo(0.05, 12);
    expect(fuselage.x).toBe(trainer.fuselage.x);
  });

  test('only the battery moves, and only along the airplane', () => {
    const { parts } = drag('battery', trainer, [0.02, 0.5]);
    parts.forEach((part, i) => {
      const [x, y, z] = trainer.parts[i].position;
      expect(part.position[0]).toBeCloseTo(x + (part.kind === 'battery' ? 0.02 : 0), 12);
      expect(part.position.slice(1)).toEqual([y, z]);
    });
  });

  test('no drag leaves the limits of a design', () => {
    const far: Vec3[] = [
      [100, 100, 0],
      [-100, -100, 0],
      [0, 0, 0],
    ];
    for (const { id } of handles) {
      for (const point of far) {
        const design = handle(id).move(trainer, point);
        expect(parseDesign(serializeDesign(design)), id).toEqual(design);
      }
    }
    expect(handle('wing-tip').move(trainer, [100, 100, 0]).wing.span).toBe(LIMITS.wing.span[1]);
  });

  test('missing parts have no handle', () => {
    expect(handle('tail').position(flyingWing)).toBeNull();
    expect(handle('battery').position({ ...trainer, parts: [] })).toBeNull();
  });
});

describe('pointer to space', () => {
  test('finds the point of the axis under the pointer', () => {
    // From 2 m above and to the side, looking exactly at (0.3, 0, 0.1).
    const target: Vec3 = [0.3, 0, 0.1];
    const origin: Vec3 = [-1, -2, 2];
    const direction: Vec3 = [1.3, 2, -1.9];
    expect(closestAlongX([5, 0, 0.1], origin, direction)).toBeCloseTo(target[0], 12);
    const hit = onHorizontalPlane(0.1, origin, direction)!;
    hit.forEach((value, i) => expect(value).toBeCloseTo(target[i], 12));
  });

  test('gives up when the answer would run away', () => {
    expect(closestAlongX([0, 0, 0], [-3, 0, 0.001], [1, 0, 0])).toBeNull();
    expect(onHorizontalPlane(0, [0, 0, 1], [1, 0, Math.sin(degToRad(-1))])).toBeNull();
    expect(onHorizontalPlane(0, [0, 0, 1], [0, 0, 1])).toBeNull();
  });
});
