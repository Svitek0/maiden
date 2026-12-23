import { type FlowState, ratesFromDimensionless } from './axes.ts';
import type { Vec3 } from './vec3.ts';
import { evaluateVlm, type VlmModel, type VlmResult } from './vlm.ts';

export type Coefficients = Omit<VlmResult, 'circulation'>;

/**
 * Change of the coefficients with one variable at a time. The first letter pair is the usual
 * name: CLα is `alpha.CL`, Cmq is `q.Cm`. Angles are in radians and rates dimensionless:
 * pb/2V, qc/2V, rb/2V. Forces are in wind axes, moments in body axes about the CG.
 */
export interface Derivatives {
  alpha: Coefficients;
  beta: Coefficients;
  p: Coefficients;
  q: Coefficients;
  r: Coefficients;
  /** Per radian of deflection. */
  controls: Record<string, Coefficients>;
}

const STEP = 1e-3;

/** Central differences around a flight state. */
export function stabilityDerivatives(model: VlmModel, state: FlowState, centerOfGravity: Vec3): Derivatives {
  const slope = (evaluate: (step: number) => VlmResult): Coefficients => {
    const above = evaluate(STEP);
    const below = evaluate(-STEP);
    const change = (key: keyof Coefficients) => (above[key] - below[key]) / (2 * STEP);
    return {
      CL: change('CL'),
      CY: change('CY'),
      CDi: change('CDi'),
      Cl: change('Cl'),
      Cm: change('Cm'),
      Cn: change('Cn'),
    };
  };
  const withState = (change: (step: number) => Partial<FlowState>) =>
    slope((step) => evaluateVlm(model, { ...state, ...change(step) }, centerOfGravity));

  // Rates in rad/s for one dimensionless unit.
  const unit = ratesFromDimensionless({ p: 1, q: 1, r: 1 }, state.speed, model.reference);
  const controls: Record<string, Coefficients> = {};
  for (const name of model.mesh.controls.keys()) {
    controls[name] = slope((step) => evaluateVlm(model, state, centerOfGravity, { [name]: step }));
  }
  return {
    alpha: withState((step) => ({ alpha: state.alpha + step })),
    beta: withState((step) => ({ beta: state.beta + step })),
    p: withState((step) => ({ p: state.p + step * unit.p })),
    q: withState((step) => ({ q: state.q + step * unit.q })),
    r: withState((step) => ({ r: state.r + step * unit.r })),
    controls,
  };
}

/**
 * Longitudinal position where extra lift from a gust acts, geometry axes [m].
 * With the CG there, the pitching moment does not change with angle of attack.
 * The usual formula divides by lift instead of the force normal to the airplane. They differ
 * by the drag, which moves the result by well under a millimeter.
 */
export function neutralPoint({ alpha }: Derivatives, centerOfGravity: Vec3, chord: number): number {
  return centerOfGravity[0] - (chord * alpha.Cm) / alpha.CL;
}

/** Distance of the CG ahead of the neutral point, fraction of chord. Positive is stable. */
export function staticMargin(derivatives: Derivatives, centerOfGravity: Vec3, chord: number): number {
  return (neutralPoint(derivatives, centerOfGravity, chord) - centerOfGravity[0]) / chord;
}
