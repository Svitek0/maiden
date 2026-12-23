import { Box3, type BufferGeometry, DoubleSide, FrontSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { buildings, FARM, type House, house, HUT } from './buildings.ts';
import { planCountry } from './country.ts';
import { place, randomNumbers } from './shapes.ts';

/** Heights where a vertical line meets the shape, in the order from its start. */
function heights(shape: BufferGeometry, [x, y]: readonly number[], from: 'above' | 'below'): number[] {
  // From above only faces that point up count, as in the picture. From below even the ones seen from inside.
  const material = new MeshBasicMaterial({ side: from === 'above' ? FrontSide : DoubleSide });
  const [start, way] = from === 'above' ? [100, -1] : [-100, 1];
  const ray = new Raycaster(new Vector3(x, y, start), new Vector3(0, 0, way));
  return ray.intersectObject(new Mesh(shape, material)).map(({ point }) => point.z);
}

const houses = [HUT, ...FARM, ...planCountry(randomNumbers(7)).houses].map((plan, i): [string, House] => [
  ['hut', 'barn', 'shed'][i] ?? `house ${i - 2} in the country`,
  plan,
]);

describe.each(houses)('%s', (_, plan) => {
  const { walls, roof } = house(plan);
  const [length, width, height] = plan.size;
  /** A place on the plan. `across` is -1 at one long wall, 0 below the ridge and 1 at the other wall. */
  const at = (along: number, across: number) => {
    const [a, b] = [(along * length) / 2.001, (across * width) / 2.001];
    const [x, y] = place(plan.north, plan.east);
    return plan.isTurned ? [x + b, y + a] : [x + a, y + b];
  };

  test('the ridge is on top and the roof falls to both long walls', () => {
    for (const along of [-1, 0, 1]) {
      const [left, middle, right] = [-1, 0, 1].map((across) => heights(roof, at(along, across), 'above')[0]);
      expect(middle).toBeGreaterThan(height + plan.ridge);
      expect(middle).toBeLessThan(height + plan.ridge + 0.5);
      for (const eaves of [left, right]) expect(middle - eaves).toBeCloseTo(plan.ridge, 1);
      expect(heights(roof, at(along, 0.5), 'above')[0]).toBeCloseTo((middle + right) / 2, 1);
    }
  });

  test('the roof lies on the walls without a gap', () => {
    for (const along of [-1, -0.4, 0, 1]) {
      for (const across of [-1, -0.5, 0, 0.3, 1]) {
        const [top] = heights(walls, at(along, across), 'above');
        expect(heights(roof, at(along, across), 'below')[0]).toBeCloseTo(top, 6);
      }
      expect(heights(walls, at(along, 1), 'above')[0]).toBeCloseTo(height, 1);
    }
  });

  test('the walls stand on the ground and the roof reaches over them', () => {
    const [body, cover] = [walls, roof].map((shape) => new Box3().setFromBufferAttribute(shape.getAttribute('position') as never));
    expect(body.min.z).toBe(0);
    for (const axis of ['x', 'y'] as const) {
      expect(cover.min[axis]).toBeLessThan(body.min[axis] - 0.3);
      expect(cover.max[axis]).toBeGreaterThan(body.max[axis] + 0.3);
    }
  });
});

test('nothing on the airfield floats or stands in something else', () => {
  const boxes = buildings().map((shape) => new Box3().setFromBufferAttribute(shape.getAttribute('position') as never));
  boxes.forEach((box, i) => {
    expect(box.min.z).toBeCloseTo(0, 6);
    for (const other of boxes.slice(i + 1)) expect(box.intersectsBox(other)).toBe(false);
  });
});
