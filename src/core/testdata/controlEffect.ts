import type { ControlSurface } from '../airplane.ts';
import type { MeshOptions } from '../mesh.ts';
import type { Vec3 } from '../vec3.ts';
import { createVlm, evaluateVlm } from '../vlm.ts';

/**
 * Change of the coefficients with one radian of a control. Flat rectangular wing with aspect
 * ratio 6, the same as `controls` in scripts/build-vlm-reference.py.
 */
export function controlEffect(control: ControlSurface, mesh: MeshOptions) {
  const sections = [0, 0.6].map((y) => ({ leadingEdge: [0, y, 0] as Vec3, chord: 0.2, incidence: 0 }));
  const model = createVlm(
    {
      surfaces: [{ name: 'Wing', mirrored: true, sections, controls: [control] }],
      reference: { area: 0.24, chord: 0.2, span: 1.2 },
    },
    mesh,
  );
  const small = 1e-3;
  const state = { speed: 13, alpha: 0, beta: 0, p: 0, q: 0, r: 0 };
  const { CL, Cl, Cm } = evaluateVlm(model, state, [0.05, 0, 0], { [control.name]: small });
  return { CL: CL / small, Cl: Cl / small, Cm: Cm / small };
}
