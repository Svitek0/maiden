import { describe, expect, test } from 'vitest';
import { AIR_DENSITY } from './air.ts';
import type { Airplane } from './airplane.ts';
import { ellipticLoad, type Flow, spanLoad, totalLift, velocityField } from './flow.ts';
import type { MeshOptions } from './mesh.ts';
import reference from './testdata/vlm-reference.json';
import { degToRad } from './units.ts';
import { dot, type Vec3 } from './vec3.ts';
import { createVlm, evaluateVlm } from './vlm.ts';

const EDITOR: MeshOptions = { spanwise: 12, chordwise: 4 };
const FINE: MeshOptions = { spanwise: 24, chordwise: 8 };
const ALPHA = degToRad(5);

function flowAround(airplane: Airplane, mesh: MeshOptions, alpha = ALPHA) {
  const model = createVlm(airplane, mesh);
  const state = { speed: 1, alpha, beta: 0, p: 0, q: 0, r: 0 };
  const result = evaluateVlm(model, state, [0, 0, 0]);
  const flow: Flow = { mesh: model.mesh, circulation: result.circulation, alpha };
  return { flow, result };
}

const wing = (tip: Vec3, rootChord: number, tipChord: number): Airplane => ({
  surfaces: [
    {
      name: 'Wing',
      mirrored: true,
      sections: [
        { leadingEdge: [0, 0, 0], chord: rootChord, incidence: 0 },
        { leadingEdge: tip, chord: tipChord, incidence: 0 },
      ],
    },
  ],
  reference: { area: tip[1] * (rootChord + tipChord), chord: (rootChord + tipChord) / 2, span: 2 * tip[1] },
});
/** The one in scripts/build-vlm-reference.py. */
const sweptWing = wing([0.6 * Math.tan(degToRad(30)), 0.6, 0.6 * Math.tan(degToRad(10))], 0.25, 0.15);

/** Aspect ratio 25, straight quarter chord line, 24 straight pieces on each half. */
const ellipticWing: Airplane = {
  surfaces: [
    {
      name: 'Wing',
      mirrored: true,
      sections: Array.from({ length: 25 }, (_, i) => {
        const y = 0.999 * Math.sin((Math.PI / 2) * (i / 24));
        const chord = 0.05 * Math.sqrt(1 - y * y);
        return { leadingEdge: [-chord / 4, y, 0], chord, incidence: 0 };
      }),
    },
  ],
  reference: { area: (Math.PI / 2) * 0.05, chord: 0.05, span: 2 },
};

describe('velocity around the wing', () => {
  const [closest, ...others] = reference.velocities;
  const error = (mesh: MeshOptions, { point, velocity }: { point: number[]; velocity: number[] }) => {
    const ours = velocityField(flowAround(sweptWing, mesh).flow)(point as unknown as Vec3);
    return Math.hypot(...ours.map((value, i) => value - velocity[i]));
  };

  test.each(others.map((sample) => [sample.point.join(', '), sample] as const))(
    'agrees with AeroSandbox at %s to 0.1 %% of the flight speed',
    (_, sample) => {
      expect(error(EDITOR, sample)).toBeLessThan(0.001);
    },
  );

  test('half a panel from a vortex it is worse, but a finer mesh helps', () => {
    expect(error(EDITOR, closest)).toBeLessThan(0.015);
    expect(error(FINE, closest)).toBeLessThan(error(EDITOR, closest) / 2);
  });

  test('no air crosses the wing at the control points', () => {
    // A straight trailing edge, so no control point lies in the wake of another strip.
    const { flow } = flowAround(wing([0, 0.6, 0.1], 0.2, 0.2), EDITOR);
    const velocity = velocityField(flow);
    const { count, controlPoint, normal } = flow.mesh;
    const at = (values: Float64Array, i: number): Vec3 => [values[3 * i], values[3 * i + 1], values[3 * i + 2]];
    for (let i = 0; i < count; i++) {
      expect(Math.abs(dot(velocity(at(controlPoint, i)), at(normal, i)))).toBeLessThan(1e-12);
    }
  });

  test('far behind an elliptic wing the downwash angle is 2 CL / (pi AR)', () => {
    const { flow, result } = flowAround(ellipticWing, { spanwise: 24, chordwise: 4 });
    const { span, area } = ellipticWing.reference;
    const expected = (2 * result.CL * area) / (Math.PI * span ** 2);
    const velocity = velocityField(flow);
    // In the middle of the strips, where a row of vortices stands for a smooth sheet. The core
    // of the vortices takes away about 2 %.
    for (const y of spanLoad(flow, 0, 1).y.filter((y) => Math.abs(y) < 0.5)) {
      const downwash = Math.sin(flow.alpha) - velocity([20, y, 0])[2];
      expect(Math.abs(downwash / expected - 1)).toBeLessThan(0.03);
    }
  });
});

describe('lift along the span', () => {
  test('its sum is the lift of the wing', () => {
    const { flow, result } = flowAround(sweptWing, EDITOR);
    const speed = 12;
    const lift = 0.5 * AIR_DENSITY * speed ** 2 * sweptWing.reference.area * result.CL;
    // The solver also counts the small changes of speed along the wing.
    expect(Math.abs(totalLift(spanLoad(flow, 0, speed)) / lift - 1)).toBeLessThan(0.02);
  });

  test('is the same on both sides and runs from the left tip to the right one', () => {
    const { y, load } = spanLoad(flowAround(sweptWing, EDITOR).flow, 0, 1);
    expect(y).toHaveLength(24);
    y.forEach((value, i) => {
      if (i > 0) expect(value).toBeGreaterThan(y[i - 1]);
      expect(value).toBeCloseTo(-y[23 - i], 12);
      expect(load[i]).toBeCloseTo(load[23 - i], 12);
    });
  });

  test('a slender elliptic wing has an elliptic load', () => {
    const load = spanLoad(flowAround(ellipticWing, { spanwise: 24, chordwise: 4 }).flow, 0, 10);
    const lift = totalLift(load);
    load.y.forEach((y, i) => {
      // At the very tip the straight pieces between the sections no longer follow the ellipse.
      if (Math.abs(y) > 0.9) return;
      expect(Math.abs(load.load[i] / ellipticLoad(lift, 2, y) - 1)).toBeLessThan(0.01);
    });
  });

  test('the ellipse has the lift it should', () => {
    let sum = 0;
    for (let i = 0; i < 2000; i++) sum += ellipticLoad(7, 1.4, -0.7 + (1.4 * (i + 0.5)) / 2000) * (1.4 / 2000);
    expect(sum).toBeCloseTo(7, 3);
  });
});
