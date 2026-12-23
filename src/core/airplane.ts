import type { MeanLine } from './meanLine.ts';
import type { Vec3 } from './vec3.ts';

// Geometry axes: x aft, y right, z up. Meters and radians.

/** One airfoil section. Surfaces are straight lofts between sections. */
export interface Section {
  leadingEdge: Vec3;
  chord: number;
  /** Angle of the chord against the x axis, positive nose up. */
  incidence: number;
  /** Mean line of the airfoil. Symmetric when left out. */
  meanLine?: MeanLine;
}

/**
 * A hinged part of a surface: elevator, rudder, aileron, flap.
 * Positive deflection:
 *   wing and tail: trailing edge down
 *   fin: trailing edge right, which turns the nose right
 *   ailerons (`opposite`): left trailing edge down and right one up, which rolls right
 * Controls with the same name move together, also across surfaces.
 */
export interface ControlSurface {
  name: string;
  /** Position of the hinge, fraction of chord. 0.7 means the last 30 % moves. */
  hinge: number;
  /** Inner and outer end, fraction of the span from root to tip. */
  from: number;
  to: number;
  /** The two halves of a mirrored surface move in opposite directions. */
  opposite?: boolean;
}

export interface LiftingSurface {
  name: string;
  /** Root to tip. For a mirrored surface only the right half. For a fin bottom to top. */
  sections: readonly Section[];
  /** Adds the left half as a mirror image across the plane y = 0. */
  mirrored: boolean;
  controls?: readonly ControlSurface[];
}

export interface Airplane {
  surfaces: readonly LiftingSurface[];
  /** Values that make the coefficients dimensionless. */
  reference: { area: number; chord: number; span: number };
}
