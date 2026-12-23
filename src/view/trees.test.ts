import { Box2, Vector2 } from 'three';
import { expect, test } from 'vitest';
import { FARM, type House, HUT } from './buildings.ts';
import { planCountry } from './country.ts';
import { randomNumbers } from './shapes.ts';
import { airfieldTrees, spreadOf, type Tree } from './trees.ts';

/** From the ends of the branches to a rectangle on the ground [m]. Negative when they are above it. */
function clearance(tree: Tree, [north, east]: [number, number], [length, width]: [number, number]): number {
  const area = new Box2().setFromCenterAndSize(new Vector2(north, east), new Vector2(length, width));
  return area.distanceToPoint(new Vector2(tree.north, tree.east)) - spreadOf(tree);
}

const toHouse = (tree: Tree, { north, east, size: [length, width], isTurned }: House) =>
  clearance(tree, [north, east], isTurned ? [width, length] : [length, width]);

const airfield = airfieldTrees(randomNumbers(7));
const country = planCountry(randomNumbers(7));

test('no tree grows into a house', () => {
  // Other numbers move the trees, so a few of them show that it is not luck.
  for (let seed = 1; seed < 40; seed++) {
    const trees = airfieldTrees(randomNumbers(seed));
    for (const plan of [HUT, ...FARM]) expect(Math.min(...trees.map((tree) => toHouse(tree, plan)))).toBeGreaterThan(0.5);
  }
  for (const plan of country.houses) {
    expect(Math.min(...country.trees.map((tree) => toHouse(tree, plan)))).toBeGreaterThan(0.5);
  }
});

test('the runway and the place of the pilot are free', () => {
  for (const tree of airfield) expect(clearance(tree, [40, 0], [170, 30])).toBeGreaterThan(10);
});

test('every direction has its trees', () => {
  const count = (isThere: (tree: Tree) => boolean) => airfield.filter(isThere).length;
  expect(count(({ slim, north }) => slim !== undefined && north > 200)).toBe(11); // poplars
  expect(count(({ isConifer, north }) => isConifer && north < -140)).toBeGreaterThan(120); // the forest
  expect(count(({ isConifer, east }) => !isConifer && east > 115 && east < 180)).toBeGreaterThan(35); // the orchard
});
