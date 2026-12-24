import type { Air } from '../foil/layer.ts';
import type { Outline } from '../foil/outline.ts';
import { type FoilFlow, type FoilResult, prepareFoil, resultOf, solveFoil } from '../foil/solver.ts';
import { degToRad } from '../units.ts';

// Shared by the tests that compare the airfoil solver with other programs.

export const czech = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');
export const percent = (part: number) => `${czech(100 * part, 1)} %`;
export const table = (header: string[], rows: string[][]) =>
  [header, header.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
export const speedName = (reynolds: number) => `Re ${reynolds / 1000} 000`;

/** Solves angle by angle, each one starts from the last. */
export function sweep(outline: Outline, degrees: readonly number[], air: Air, corners?: number): (FoilResult | null)[] {
  const foil = prepareFoil(outline, corners);
  let last: FoilFlow | null = null;
  return degrees.map((angle) => {
    const flow = solveFoil(foil, degToRad(angle), air, last);
    if (flow) last = flow;
    return flow && resultOf(foil, flow);
  });
}
