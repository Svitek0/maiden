import { ALPHAS_DEG } from '../airfoils.ts';

export interface PolarSummary {
  /** Angles are in degrees, like the columns of the polars. */
  mostLift: { cl: number; alpha: number };
  leastDrag: { cd: number; cl: number };
  bestGlide: { ratio: number; alpha: number };
  /** Null when the lift is never zero at the known angles. */
  zeroLift: { alpha: number; cm: number } | null;
}

type Values = { cl: number; cd: number; cm: number };

/** The numbers by which airfoils are compared, from one polar. Null when nothing is known yet. */
export function summaryOf(row: readonly (Values | null)[]): PolarSummary | null {
  const known = row.flatMap((values, i) => (values ? [{ ...values, alpha: ALPHAS_DEG[i] }] : []));
  if (known.length < 3) return null;
  const best = (measure: (values: (typeof known)[number]) => number) =>
    known.reduce((most, values) => (measure(values) > measure(most) ? values : most));
  const zero = known.findIndex(({ cl }, i) => i > 0 && known[i - 1].cl < 0 && cl >= 0);
  const between = () => {
    const [a, b] = [known[zero - 1], known[zero]];
    const part = -a.cl / (b.cl - a.cl);
    return { alpha: a.alpha + part * (b.alpha - a.alpha), cm: a.cm + part * (b.cm - a.cm) };
  };
  // Far past the stall the lift of a flat plate has its second hill, which is not what anyone asks about.
  const flying = known.filter(({ alpha }) => Math.abs(alpha) <= FLYING);
  const top = flying.reduce((most, values) => (values.cl > most.cl ? values : most), flying[0] ?? known[0]);
  const low = best(({ cd }) => -cd);
  const glide = best(({ cl, cd }) => cl / cd);
  return {
    mostLift: { cl: top.cl, alpha: top.alpha },
    leastDrag: { cd: low.cd, cl: low.cl },
    bestGlide: { ratio: glide.cl / glide.cd, alpha: glide.alpha },
    zeroLift: zero === -1 ? null : between(),
  };
}

const FLYING = 20;
