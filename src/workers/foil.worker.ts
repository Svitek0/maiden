import type { Contour } from '../core/airfoils.ts';
import type { Air } from '../core/foil/layer.ts';
import { outlineOfContour } from '../core/foil/outline.ts';
import { type FoilPicture, type LostPicture, lostPictureOf, pictureOf } from '../core/foil/picture.ts';
import { flowAt, type PolarRow, polarRow, searchFlow } from '../core/foil/polar.ts';
import { type Foil, type FoilFlow, prepareFoil } from '../core/foil/solver.ts';

/**
 * One angle to draw, or a polar for one Reynolds number. While something is `isMoving`, only the quick
 * way is tried, because the next shape is already waiting.
 */
export type FoilRequest = { contour: Contour; air: Air } & ({ alpha: number; isMoving: boolean } | { alpha?: undefined });
export type FoilReply = { picture: FoilPicture | LostPicture } | { row: PolarRow } | { error: string };

/** The last airfoil and its flow, because usually only the angle changes. */
let last: { contour: Contour; foil: Foil; flow: FoilFlow | null; searchedIn: Air | null } | null = null;

const isSame = (a: Contour, b: Contour): boolean =>
  a.upper.every((z, i) => z === b.upper[i]) && a.lower.every((z, i) => z === b.lower[i]);
const isSameAir = (a: Air, b: Air): boolean => a.reynolds === b.reynolds && a.critical === b.critical;

const CLOSE = 0.01;
const isClose = (a: Contour, b: Contour): boolean =>
  a.upper.every((z, i) => Math.abs(z - b.upper[i]) < CLOSE) && a.lower.every((z, i) => Math.abs(z - b.lower[i]) < CLOSE);

function reply(request: FoilRequest): FoilReply {
  const { contour, air } = request;
  try {
    if (request.alpha === undefined) return { row: polarRow(contour, air) };
    if (!last || !isSame(last.contour, contour)) {
      // While a point is pulled the airfoil changes a little at a time, and the last flow is a good start.
      const flow = last && isClose(last.contour, contour) ? last.flow : null;
      last = { contour, foil: prepareFoil(outlineOfContour(contour)), flow, searchedIn: null };
    }
    const { foil } = last;
    let flow = last.flow || request.isMoving ? flowAt(foil, request.alpha, air, last.flow) : null;
    // A thorough search is slow, so it is done only once for every shape.
    if (!flow && !request.isMoving && !(last.searchedIn && isSameAir(last.searchedIn, air))) {
      const found = searchFlow(contour, foil, request.alpha, air);
      flow = found.flow;
      last.flow = found.first;
      last.searchedIn = air;
    }
    last.flow = flow ?? last.flow;
    return { picture: flow ? pictureOf(foil, flow) : lostPictureOf(foil, request.alpha) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

self.onmessage = ({ data }: MessageEvent<FoilRequest>) => self.postMessage(reply(data));
