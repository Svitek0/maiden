import type { Contour } from '../core/airfoils.ts';
import type { Air } from '../core/foil/layer.ts';
import { outlineOfContour } from '../core/foil/outline.ts';
import { type FoilPicture, pictureOf } from '../core/foil/picture.ts';
import { flowAt, type PolarRow, polarRow } from '../core/foil/polar.ts';
import { type Foil, type FoilFlow, prepareFoil } from '../core/foil/solver.ts';

/** One angle to draw, or a polar for one Reynolds number. */
export type FoilRequest = { contour: Contour; air: Air } & ({ alpha: number } | { alpha?: undefined });
/** Null when there is no steady flow at that angle. */
export type FoilReply = { picture: FoilPicture | null } | { row: PolarRow } | { error: string };

/** The last airfoil and its flow, because usually only the angle changes. */
let last: { contour: Contour; foil: Foil; flow: FoilFlow | null } | null = null;

const isSame = (a: Contour, b: Contour): boolean =>
  a.upper.every((z, i) => z === b.upper[i]) && a.lower.every((z, i) => z === b.lower[i]);

function reply({ contour, air, alpha }: FoilRequest): FoilReply {
  try {
    if (alpha === undefined) return { row: polarRow(contour, air) };
    if (!last || !isSame(last.contour, contour)) last = { contour, foil: prepareFoil(outlineOfContour(contour)), flow: null };
    const flow = flowAt(last.foil, alpha, air, last.flow);
    last.flow = flow ?? last.flow;
    return { picture: flow && pictureOf(last.foil, flow) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

self.onmessage = ({ data }: MessageEvent<FoilRequest>) => self.postMessage(reply(data));
