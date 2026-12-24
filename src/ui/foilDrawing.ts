import type { Loss } from '../core/foil/hold.ts';
import type { FoilPicture, LayerKind, LostPicture, SurfacePoint } from '../core/foil/picture.ts';
import { radToDeg } from '../core/units.ts';
import type { ChartSpec, Line } from './lineChart.ts';
import { path, type Point, smoothPath, svg, tag } from './svg.ts';

// The airfoil in the wind with the slowed air around it, and what it means in words.

export const LAYER_COLORS: Record<LayerKind, string> = { laminar: 'wing', turbulent: 'handle', separated: 'ink' };

/** Widths of the drawing in chords: a bit of air in front, the airfoil and a piece of the wake. */
const [IN_FRONT, WHOLE] = [0.04, 1.2];
const PIVOT = 0.25;
/** Room for the largest angle of an ordinary airfoil, and how much of it is above the chord. */
const [HEIGHT, ABOVE] = [0.42, 0.18];
/** On a phone a finger needs more than that [px]. */
const LEAST_HEIGHT = 170;
/** No part of the airfoil comes closer to the edge, so there is always room for its points [px]. */
const EDGE = 9;

export interface Placement {
  height: number;
  /** From fractions of the chord to the drawing. */
  at: (x: number, z: number) => Point;
  /** And back. */
  from: (across: number, down: number) => Point;
}

const between = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));

/**
 * The wind blows straight along the page, so the airfoil turns. An ordinary one always has the same size
 * and place. When some part would get out of the drawing, the airfoil moves, and if that is not enough, shrinks.
 */
export function placement(alpha: number, width: number, outline: readonly Point[]): Placement {
  const usual = width / WHOLE;
  const height = Math.max(LEAST_HEIGHT, Math.round(HEIGHT * usual));
  const [cos, sin] = [Math.cos(alpha), Math.sin(alpha)];
  const turned = (x: number, z: number): Point => [PIVOT + (x - PIVOT) * cos + z * sin, z * cos - (x - PIVOT) * sin];
  let [left, right, low, high] = [0, 1, 0, 0];
  for (const [x, z] of outline) {
    const [along, up] = turned(x, z);
    [left, right, low, high] = [Math.min(left, along), Math.max(right, along), Math.min(low, up), Math.max(high, up)];
  }
  const scale = Math.min(usual, (width - 2 * EDGE) / (right - left), (height - 2 * EDGE) / (high - low));
  const startX = between((width - WHOLE * scale) / 2 + IN_FRONT * scale, EDGE - left * scale, width - EDGE - right * scale);
  const startY = between((height * ABOVE) / HEIGHT, EDGE + high * scale, height - EDGE + low * scale);
  return {
    height,
    at: (x, z) => {
      const [along, up] = turned(x, z);
      return [startX + scale * along, startY - scale * up];
    },
    from: (across, down) => {
      const [along, up] = [(across - startX) / scale - PIVOT, (startY - down) / scale];
      return [PIVOT + along * cos - up * sin, along * sin + up * cos];
    },
  };
}

/** Neighbouring points with the same kind of layer. The runs share their ends, so nothing is missing between them. */
function runsOf(points: readonly SurfacePoint[]): { kind: LayerKind; points: SurfacePoint[] }[] {
  const runs: { kind: LayerKind; points: SurfacePoint[] }[] = [];
  for (const point of points) {
    const last = runs[runs.length - 1];
    if (last?.kind === point.kind) last.points.push(point);
    else {
      last?.points.push(point);
      runs.push({ kind: point.kind, points: [point] });
    }
  }
  return runs;
}

export const isLost = (picture: FoilPicture | LostPicture): picture is LostPicture => 'holding' in picture;

/** `other` is an airfoil to compare with, drawn as a dashed line. */
export function foilDrawing(outline: readonly Point[], picture: FoilPicture | LostPicture | null, alpha: number, width: number, other: readonly Point[] | null = null): string {
  const { height, at } = placement(alpha, width, outline);
  const air = !picture ? [] : isLost(picture) ? lostAir(outline, picture, at) : solvedAir(picture, at);
  const skin = smoothPath(outline.map(([x, z]) => at(x, z)), true);
  return svg(
    width,
    height,
    `Airfoil at ${radToDeg(alpha).toFixed(1)} degrees with the slowed air around it`,
    ...air,
    tag('path', { d: skin, 'stroke-width': 1.5, 'stroke-linejoin': 'round', style: 'fill:var(--skin);stroke:var(--ink)' }),
    other ? tag('path', { d: smoothPath(other.map(([x, z]) => at(x, z)), true), 'stroke-dasharray': '5 4', style: 'fill:none;stroke:var(--quiet)' }) : '',
  );
}

function solvedAir({ upper, lower, wake }: FoilPicture, at: Placement['at']): string[] {
  const fill = (points: Point[], color: string, opacity: number) =>
    tag('path', { d: path(points, true), 'fill-opacity': opacity, style: `fill:var(--${color})` });
  const layers = [upper, lower].flatMap((side) =>
    runsOf(side).map(({ kind, points }) => {
      const edge = points.map(({ x, z, out, layer }) => at(x + out[0] * layer, z + out[1] * layer));
      return fill([...points.map(({ x, z }) => at(x, z)), ...edge.reverse()], LAYER_COLORS[kind], 0.45);
    }),
  );
  const above = wake.map(({ x, z, layer }) => at(x, z + layer / 2));
  const below = wake.map(({ x, z, layer }) => at(x, z - layer / 2)).reverse();
  return [fill([...above, ...below], LAYER_COLORS.turbulent, 0.2), ...layers];
}

/** Without a solution only the surface behind the place where the air comes off is known, not how thick the dead air is. */
function lostAir(outline: readonly Point[], { holding }: LostPicture, at: Placement['at']): string[] {
  const nose = outline.reduce((front, [x], i) => (x < outline[front][0] ? i : front), 0);
  return ([[holding.upper, outline.slice(0, nose + 1).reverse()], [holding.lower, outline.slice(nose)]] as const).flatMap(([from, side]) => {
    if (from === null) return [];
    const next = Math.max(1, side.findIndex(([x]) => x > from));
    const [a, b] = [side[next - 1], side[next]];
    const start: Point = [from, a[1] + ((b[1] - a[1]) * (from - a[0])) / (b[0] - a[0] || 1)];
    const line = smoothPath([start, ...side.slice(next)].map(([x, z]) => at(x, z)));
    return [tag('path', { d: line, 'stroke-width': 13, 'stroke-linecap': 'round', 'stroke-opacity': 0.45, style: `fill:none;stroke:var(--${LAYER_COLORS.separated})` })];
  });
}

const percent = (x: number): string => `${Math.round(100 * between(x, 0, 1))} %`;

/** Where the air leaves the surface and where it comes back. A hair of it means nothing. */
function separationOf(points: readonly SurfacePoint[]): { from: number; to: number } | null {
  let widest: { from: number; to: number } | null = null;
  for (const { kind, points: run } of runsOf(points)) {
    const found = { from: run[0].x, to: run[run.length - 1].x };
    if (kind === 'separated' && found.to - found.from > (widest ? widest.to - widest.from : 0.02)) widest = found;
  }
  return widest;
}

/** Separation that starts before this place and does not return is taken for a stall. */
const STALLING = 0.75;

export interface FoilReport {
  sentences: string[];
  /** The numbers are not to be trusted here. */
  caution: string;
}

export function describe({ result, upper, lower }: FoilPicture): FoilReport {
  const [above, below] = result.transition;
  const turn = (x: number, where: string) => (x > 0.995 ? `stays calm all the way ${where}` : `turns turbulent at ${percent(x)} ${where}`);
  const sentences = [`The layer ${turn(above, 'above')} and ${turn(below, 'below')}.`];
  for (const [points, where] of [[upper, 'above'], [lower, 'below']] as const) {
    const gap = separationOf(points);
    if (!gap) continue;
    sentences.push(
      gap.to > 0.99
        ? `It comes off ${where} at ${percent(gap.from)} and does not return.`
        : `It comes off ${where} at ${percent(gap.from)} and returns at ${percent(gap.to)}, a bubble.`,
    );
  }
  const worst = [upper, lower].map(separationOf).some((gap) => gap && gap.to > 0.99 && gap.from < STALLING);
  return { sentences, caution: worst ? 'The airfoil is stalling. From here on the numbers are only rough.' : '' };
}

/** What can be said without a solution. The place is only an estimate. */
export function describeLost({ holding }: LostPicture): FoilReport {
  const places = (['upper', 'lower'] as const).flatMap((side) => (holding[side] === null ? [] : [placeText({ side, x: holding[side] })]));
  return {
    sentences: ['No steady flow was found at this angle.', ...(places.length > 0 ? [`By an estimate the air comes off ${places.join(' and ')} and does not return.`] : [])],
    caution: 'The airfoil is stalled here.',
  };
}

export const placeText = ({ side, x }: Loss): string => `${side === 'upper' ? 'above' : 'below'} at ${percent(x)}`;

/** Suction points up, as is usual for airfoils. */
export function pressureChart(picture: FoilPicture | LostPicture): ChartSpec {
  // The nose may reach a hair past zero, and the axis would start far in front of it.
  const pointsOf = <T extends { x: number }>(side: readonly T[], read: (point: T) => number) =>
    side.map((point): Point => [between(point.x, 0, 1), -read(point)]);
  const { upper, lower }: Pick<LostPicture, 'upper' | 'lower'> = picture;
  const ideal = [...pointsOf(upper, (point) => point.ideal), null, ...pointsOf(lower, (point) => point.ideal)];
  const line = (name: string, color: string, points: readonly SurfacePoint[]): Line => ({ name, color, points: pointsOf(points, (point) => point.pressure) });
  return {
    title: 'Pressure',
    x: 'along the chord',
    y: '−Cp, suction is up',
    lines: [
      ...(isLost(picture) ? [] : [line('Above', 'above', picture.upper), line('Below', 'below', picture.lower)]),
      { name: 'No friction', color: 'quiet', isDashed: true, points: ideal },
    ],
  };
}

/** Airfoils look alike when they are this small, so in the list they are thicker. */
const ICON_STRETCH = 1.7;

/** A small outline for the list. */
export function foilIcon(outline: readonly Point[], width: number, height: number): string {
  const scale = width - 2;
  const middle = outline.reduce((sum, [, z]) => sum + z, 0) / outline.length;
  const points = outline.map(([x, z]): Point => [1 + scale * x, height / 2 - ICON_STRETCH * scale * (z - middle)]);
  return tag('svg', { viewBox: `0 0 ${width} ${height}`, width, height, 'aria-hidden': 'true' }, tag('path', { d: path(points, true), style: 'fill:var(--shell)' }));
}
