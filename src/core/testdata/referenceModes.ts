import { AIR_DENSITY, GRAVITY } from '../air.ts';
import { flowStateOf, fromWindAxes, geometryToBody } from '../axes.ts';
import type { MassProperties } from '../mass.ts';
import { type Mode, modesOf } from '../modes.ts';
import { motionRates } from '../rigidBody.ts';
import { add, scale, type Vec3 } from '../vec3.ts';
import { createVlm, evaluateVlm } from '../vlm.ts';
import { referenceAirplane } from './referenceAirplane.ts';

/**
 * The reference airplane in the flight for which SPEC.md gives its expected motions. The friction
 * is a guess, SPEC.md does not say it.
 */
export function referenceModes(friction = 0.035): Mode[] {
  const [mass, speed, centerOfGravity]: [number, number, Vec3] = [0.9, 13, [0.084, 0, 0]];
  const { area, chord, span } = referenceAirplane.reference;
  const zeroLift = (-3 * Math.PI) / 180;
  const surfaces = referenceAirplane.surfaces.map((surface, i) => ({
    ...surface,
    sections: surface.sections.map((section) => (i ? section : { ...section, incidence: section.incidence - zeroLift })),
  }));
  const model = createVlm({ ...referenceAirplane, surfaces }, { spanwise: 12, chordwise: 4 });
  const air = (state: { speed: number; alpha: number }, elevator: number) =>
    evaluateVlm(model, { beta: 0, p: 0, q: 0, r: 0, ...state }, centerOfGravity, { elevator });

  // Balance: two straight lines in two unknowns.
  const needed = (2 * mass * GRAVITY) / (AIR_DENSITY * speed ** 2 * area);
  let [alpha, elevator] = [0, 0];
  for (let i = 0; i < 4; i++) {
    const [now, a, e] = [air({ speed, alpha }, elevator), air({ speed, alpha: alpha + 1e-3 }, elevator), air({ speed, alpha }, elevator + 1e-3)];
    const [La, Le, Ma, Me] = [a.CL - now.CL, e.CL - now.CL, a.Cm - now.Cm, e.Cm - now.Cm].map((change) => change / 1e-3);
    const determinant = La * Me - Le * Ma;
    const [lift, moment] = [needed - now.CL, -now.Cm];
    alpha += (lift * Me - Le * moment) / determinant;
    elevator += (La * moment - lift * Ma) / determinant;
  }

  const body: MassProperties = {
    mass,
    centerOfGravity,
    inertia: { xx: 0.025, yy: 0.035, zz: 0.055, xy: 0, xz: 0, yz: 0 },
  };
  const forward: Vec3 = [Math.cos(alpha), 0, Math.sin(alpha)];
  const thrust = scale(forward, (AIR_DENSITY / 2) * speed ** 2 * area * (friction + air({ speed, alpha }, elevator).CDi));
  return modesOf(
    (state) => {
      const flow = flowStateOf(state.velocity, state.rates);
      const { CL, CDi, CY, Cl, Cm, Cn } = evaluateVlm(model, flow, centerOfGravity, { elevator });
      const force = (AIR_DENSITY / 2) * flow.speed ** 2 * area;
      const wind = { lift: force * CL, drag: force * (CDi + friction), side: force * CY };
      return motionRates(body, state, {
        force: add(geometryToBody(fromWindAxes(wind, flow)), thrust),
        moment: [force * span * Cl, force * chord * Cm, force * span * Cn],
      });
    },
    { velocity: scale(forward, speed), rates: [0, 0, 0], roll: 0, pitch: alpha },
  );
}
