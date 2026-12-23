import { GRAVITY } from '../core/air.ts';
import { ellipticLoad, type SpanLoad, totalLift } from '../core/flow.ts';
import { mToMm } from '../core/units.ts';

// Prepares the lift along the span for the chart. uPlot wants one common x for all lines.

/** N/m to g/cm: the mass that every centimetre of the span carries. */
const toGramsPerCm = (load: number): number => ((load / GRAVITY) * 1000) / 100;

export interface LoadTable {
  /** Distance from the middle of the airplane [mm]. */
  x: number[];
  wing: (number | null)[];
  tail: (number | null)[];
  ellipse: number[];
  /** The wing in level flight, to compare with. */
  level: (number | null)[];
}

interface Loads {
  wing: SpanLoad;
  tail: SpanLoad | null;
  level: { wing: SpanLoad };
}

export function loadTable({ wing, tail, level }: Loads, span: number): LoadTable {
  const y = [...new Set([-span / 2, ...wing.y, ...(tail?.y ?? []), span / 2])].sort((a, b) => a - b);
  const lift = totalLift(wing);
  return {
    x: y.map(mToMm),
    wing: y.map((at) => loadAt(wing, at)),
    tail: y.map((at) => (tail ? loadAt(tail, at) : null)),
    ellipse: y.map((at) => toGramsPerCm(ellipticLoad(lift, span, at))),
    level: y.map((at) => loadAt(level.wing, at)),
  };
}

/** Straight line between two strips. Null outside of the surface. */
function loadAt({ y, load }: SpanLoad, at: number): number | null {
  const next = y.findIndex((value) => value >= at);
  if (next === -1 || at < y[0]) return null;
  if (next === 0 || y[next] === at) return toGramsPerCm(load[next]);
  const t = (at - y[next - 1]) / (y[next] - y[next - 1]);
  return toGramsPerCm(load[next - 1] + t * (load[next] - load[next - 1]));
}
