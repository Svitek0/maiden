import { Raycaster, Vector3 } from 'three';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { buildings } from './buildings.ts';
import { nearestSquare, PERIOD, planCountry, REACH } from './country.ts';
import { Scenery } from './scenery.ts';
import { place, randomNumbers, shadowOf } from './shapes.ts';

const country = planCountry(randomNumbers(7));

test('the meadow with the airfield is free of what repeats', () => {
  const things = [...country.trees, ...country.houses, ...country.bales.map(([x, y]) => ({ north: -x, east: y }))];
  for (const { north, east } of things) expect(Math.max(Math.abs(north), Math.abs(east))).toBeGreaterThan(290);
});

test('no bale is in a house', () => {
  for (const [x, y] of country.bales) {
    for (const { north, east } of country.houses) expect(Math.hypot(-x - north, y - east)).toBeGreaterThan(18);
  }
});

test('the land moves by whole squares and stays below the eye', () => {
  for (const eye of [0, 1019, 1021, -3500, 123456]) {
    expect(nearestSquare(eye) % PERIOD).toBeCloseTo(0, 9);
    expect(Math.abs(nearestSquare(eye) - eye)).toBeLessThanOrEqual(PERIOD / 2);
  }
});

test('shadows fall away from the sun, to the northeast', () => {
  for (const shape of buildings()) {
    shape.computeBoundingBox();
    const { min, max } = shape.boundingBox!;
    const outline = shadowOf(shape);
    expect(Math.min(...outline.map(([x]) => x))).toBeLessThan(min.x - 0.2);
    expect(Math.max(...outline.map(([, y]) => y))).toBeGreaterThan(max.y + 0.2);
    expect(Math.max(...outline.map(([x]) => x))).toBeLessThanOrEqual(max.x + 1e-6); // nothing to the south
  }
});

describe('far away from the airfield', () => {
  let scenery: Scenery;
  beforeAll(() => {
    // There is no canvas here. The pictures stay empty, only the shapes matter.
    const context = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
    scenery = new Scenery();
  });
  afterAll(() => vi.unstubAllGlobals());

  const directions = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12);
  const places = [[0, 0], [1015, -1025], [4000, 700], [-20000, 55555]] as const;
  const lookFrom = (north: number, east: number, height: number) => {
    const eye = new Vector3(...place(north, east, height));
    scenery.update(eye, [3, 0, 0], 0.02);
    scenery.objects.updateMatrixWorld(true);
    return (from: Vector3, way: Vector3) => new Raycaster(from, way).intersectObjects(scenery.objects.children, true);
  };

  test.each(places)('there is flat ground up to the haze, %d m north and %d m east', (north, east) => {
    const hits = lookFrom(north, east, 60);
    for (const angle of directions) {
      const { far } = scenery.fog;
      const spot = new Vector3(...place(north + far * Math.cos(angle), east + far * Math.sin(angle), 60));
      const down = hits(spot, new Vector3(0, 0, -1));
      expect(down.some(({ point }) => Math.abs(point.z) < 1e-6)).toBe(true);
    }
  });

  test.each(places.slice(1))('nothing high comes near, %d m north and %d m east', (north, east) => {
    const eye = new Vector3(...place(north, east, 40)); // above every tree in the country
    const hits = lookFrom(north, east, 40);
    for (const angle of directions) {
      const [first] = hits(eye, new Vector3(...place(Math.cos(angle), Math.sin(angle))));
      expect(first.distance).toBeGreaterThan(2000);
    }
  });

  test('the drawn ground is larger than the sight from any place in the square', () => {
    expect(REACH - PERIOD / 2).toBeGreaterThan(scenery.fog.far);
  });
});
