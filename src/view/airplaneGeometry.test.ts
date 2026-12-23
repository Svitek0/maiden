import { describe, expect, test } from 'vitest';
import { toAirplane } from '../core/designModel.ts';
import { WETTED } from '../core/drag.ts';
import { flyingWing, trainer } from '../core/templates.ts';
import { degToRad } from '../core/units.ts';
import { cross, norm, sub, type Vec3 } from '../core/vec3.ts';
import type { Deflections } from '../core/vlm.ts';
import { fuselageShape, surfaceShapes } from './airplaneGeometry.ts';

/** Lowest z among the points at the very back of every skin: right wing, left wing, tail. */
function trailingEdges(design: typeof trainer, deflections: Deflections) {
  return surfaceShapes(design, deflections).map(({ skins }) =>
    skins.map((skin) => {
      skin.computeBoundingBox();
      return skin.boundingBox!.min.z;
    }),
  );
}

describe('drawn controls', () => {
  test('nothing moves without a deflection', () => {
    expect(trailingEdges(trainer, { elevator: 0, aileron: 0 })).toEqual(trailingEdges(trainer, {}));
  });

  test('positive aileron: the right one goes up and the left one down, as in the solver', () => {
    const { controls } = toAirplane(trainer).surfaces[0];
    expect(controls![0]).toMatchObject({ name: 'aileron', opposite: true });
    /** Trailing edge where the aileron starts. The loop around the airfoil begins there. */
    const edges = (deflections: Deflections) =>
      surfaceShapes(trainer, deflections)
        .slice(0, 2)
        .map(({ skins }) => skins[1].getAttribute('position').getZ(0));
    const [flat] = edges({});
    const [right, left] = edges({ aileron: degToRad(20) });
    const { wing } = trainer;
    const { hinge, from } = wing.aileron!;
    const chord = wing.rootChord + (wing.tipChord - wing.rootChord) * from;
    const travel = (1 - hinge) * chord * Math.sin(degToRad(20));
    // A cambered airfoil in a turned wing makes the two slightly different.
    expect(Math.abs((right - flat) / travel - 1)).toBeLessThan(0.05);
    expect(Math.abs((flat - left) / travel - 1)).toBeLessThan(0.05);
  });

  test('elevator down lowers its trailing edge', () => {
    const [flat, down] = [0, degToRad(20)].map((elevator) => trailingEdges(trainer, { elevator })[2][0]);
    expect(down).toBeLessThan(flat - 0.005);
  });

  test('on a flying wing the elevator and the aileron add up', () => {
    const edge = (deflections: Deflections) =>
      surfaceShapes(flyingWing, deflections)[0].skins[1].getAttribute('position').getZ(0);
    const angle = degToRad(10);
    expect(edge({ elevator: angle, aileron: angle })).toBeCloseTo(edge({}), 9);
    expect(edge({ elevator: angle, aileron: -angle })).toBeCloseTo(edge({ elevator: 2 * angle }), 9);
  });
});

test('the drag estimate uses the surface of the drawn fuselage', () => {
  const fuselage = { ...trainer.fuselage, mass: 0 };
  const shape = fuselageShape(fuselage);
  const position = shape.getAttribute('position');
  const corner = (i: number): Vec3 => [position.getX(i), position.getY(i), position.getZ(i)];
  const index = shape.getIndex()!.array;
  let area = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]].map(corner);
    area += norm(cross(sub(b, a), sub(c, a))) / 2;
  }
  expect(area / (WETTED * (fuselage.width + fuselage.height) * fuselage.length)).toBeCloseTo(1, 1);
});
