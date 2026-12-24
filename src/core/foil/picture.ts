import { layerAt } from './closures.ts';
import { pressureForces, surfaceSpeed } from './potential.ts';
import { distancesOf, type Foil, type FoilFlow, type FoilResult, resultOf, sideOf } from './solver.ts';

// What the airfoil screen draws for one angle.

export type LayerKind = 'laminar' | 'turbulent' | 'separated';

/** One place on the surface, fractions of the chord. */
export interface SurfacePoint {
  x: number;
  z: number;
  /** Pressure coefficient, 1 where the air stops. */
  pressure: number;
  /** The same if the air had no friction. */
  ideal: number;
  /** Direction out of the airfoil. */
  out: readonly [number, number];
  /** How far the slowed air pushes the flow away. */
  layer: number;
  kind: LayerKind;
}

export interface FoilPicture {
  result: FoilResult;
  /** Lift without friction. */
  idealLift: number;
  /** From the nose to the trailing edge. */
  upper: SurfacePoint[];
  lower: SurfacePoint[];
  wake: { x: number; z: number; layer: number }[];
}

export function pictureOf(foil: Foil, flow: FoilFlow): FoilPicture {
  const { panels, potential } = foil;
  const { x, z } = panels;
  const n = x.length;
  const ideal = surfaceSpeed(potential, flow.alpha);
  const at = distancesOf(panels, flow.wake, flow.speed, flow.stagnation);
  const side = (which: 0 | 1): SurfacePoint[] =>
    sideOf(flow, n, which).map((i, k) => {
      const [before, after] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
      const [dx, dz] = [x[after] - x[before], z[after] - z[before]];
      const length = Math.hypot(dx, dz);
      const isLaminar = k < flow.laminar[which];
      const { friction } = layerAt(isLaminar ? 'laminar' : 'turbulent', flow.theta[i], flow.delta[i], flow.third[i], Math.abs(flow.speed[i]), flow.air.reynolds);
      return {
        x: x[i],
        z: z[i],
        pressure: 1 - flow.speed[i] ** 2,
        ideal: 1 - ideal[i] ** 2,
        // The corners go around against the clock, so the outside is on the right.
        out: [dz / length, -dx / length],
        layer: flow.delta[i],
        // Right at the nose there is no layer to come off yet.
        kind: friction < 0 && at[i] > 0.01 ? 'separated' : isLaminar ? 'laminar' : 'turbulent',
      };
    });
  return {
    result: resultOf(foil, flow),
    idealLift: pressureForces(panels, ideal, flow.alpha).cl,
    upper: side(0),
    lower: side(1),
    wake: Array.from(flow.wake.x, (back, i) => ({ x: back, z: flow.wake.z[i], layer: flow.delta[n + i] + flow.gap[n + i] })),
  };
}
