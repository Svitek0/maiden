import { reynoldsNumber } from './air.ts';
import { type AirfoilId, polarAt } from './airfoils.ts';
import type { FuselageDesign } from './design.ts';
import type { Mesh } from './mesh.ts';

// Drag from friction. The drag from lift comes from the Trefftz plane in vlm.ts.
// Both functions return the drag area D/q [m^2], so they can be added up.

/**
 * Friction of the wing, tail and fin, read from the polars strip by strip.
 * `angles` is the angle at which the air meets the airfoil of every strip, without the wash of the rest.
 */
export function surfaceDragArea(mesh: Mesh, airfoils: readonly AirfoilId[], angles: readonly number[], speed: number): number {
  return angles.reduce((total, angle, strip) => {
    const surface = mesh.surfaceOfStrip[strip];
    const chord = mesh.chordOfStrip[strip];
    const [dy, dz] = [1, 2].map((axis) => mesh.wakeEnd[3 * strip + axis] - mesh.wakeStart[3 * strip + axis]);
    return total + polarAt(airfoils[surface], angle, reynoldsNumber(speed, chord)).cd * chord * Math.hypot(dy, dz);
  }, 0);
}

/** Wetted area of the drawn shape as a multiple of (width + height) * length. */
export const WETTED = 1.4;

/**
 * A turbulent flat plate with the wetted area of the fuselage (Prandtl and Schlichting), and more
 * for its thickness (Raymer, Aircraft Design). Without a landing gear, cooling holes or gaps.
 */
export function fuselageDragArea({ length, width, height }: FuselageDesign, speed: number): number {
  const friction = 0.455 / Math.log10(reynoldsNumber(speed, length)) ** 2.58;
  const slenderness = (2 * length) / (width + height);
  const thickness = 1 + 60 / slenderness ** 3 + slenderness / 400;
  return friction * thickness * WETTED * (width + height) * length;
}
