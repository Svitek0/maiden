import type { FoilPicture, LayerKind, SurfacePoint } from '../core/foil/picture.ts';
import { radToDeg } from '../core/units.ts';
import type { ChartSpec, Line } from './lineChart.ts';
import { path, type Point, svg, tag } from './svg.ts';

// The airfoil in the wind with the slowed air around it, and what it means in words.

export const LAYER_COLORS: Record<LayerKind, string> = { laminar: 'wing', turbulent: 'handle', separated: 'ink' };

/** Widths of the drawing in chords: a bit of air in front, the airfoil and a piece of the wake. */
const [IN_FRONT, WHOLE] = [0.06, 1.34];
const PIVOT = 0.25;
/** Room for the largest angle, and how much of it is above the chord. */
const [HEIGHT, ABOVE] = [0.41, 0.17];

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

export function foilDrawing(outline: readonly Point[], picture: FoilPicture | null, alpha: number, width: number): string {
  const scale = width / WHOLE;
  const height = Math.round(HEIGHT * scale);
  const [cos, sin] = [Math.cos(alpha), Math.sin(alpha)];
  /** The wind blows straight along the page, so the airfoil turns. */
  const at = (x: number, z: number): Point => [
    scale * (IN_FRONT + PIVOT + (x - PIVOT) * cos + z * sin),
    ABOVE * scale - scale * (z * cos - (x - PIVOT) * sin),
  ];
  const fill = (points: Point[], color: string, opacity: number) =>
    tag('path', { d: path(points, true), 'fill-opacity': opacity, style: `fill:var(--${color})` });
  const layers = picture
    ? [picture.upper, picture.lower].flatMap((side) =>
        runsOf(side).map(({ kind, points }) => {
          const edge = points.map(({ x, z, out, layer }) => at(x + out[0] * layer, z + out[1] * layer));
          return fill([...points.map(({ x, z }) => at(x, z)), ...edge.reverse()], LAYER_COLORS[kind], 0.45);
        }),
      )
    : [];
  const wake = picture
    ? fill(
        [
          ...picture.wake.map(({ x, z, layer }) => at(x, z + layer / 2)),
          ...picture.wake.map(({ x, z, layer }) => at(x, z - layer / 2)).reverse(),
        ],
        LAYER_COLORS.turbulent,
        0.2,
      )
    : '';
  return svg(
    width,
    height,
    `Airfoil at ${radToDeg(alpha).toFixed(1)} degrees with the slowed air around it`,
    wake,
    ...layers,
    tag('path', { d: path(outline.map(([x, z]) => at(x, z)), true), 'stroke-width': 1.5, 'stroke-linejoin': 'round', style: 'fill:var(--skin);stroke:var(--ink)' }),
  );
}

const percent = (x: number): string => `${Math.round(100 * Math.min(1, Math.max(0, x)))} %`;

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

/** Suction points up, as is usual for airfoils. */
export function pressureChart({ upper, lower }: FoilPicture): ChartSpec {
  const line = (name: string, color: string, points: readonly SurfacePoint[], key: 'pressure' | 'ideal' = 'pressure'): Line => ({
    name,
    color,
    // The nose may reach a hair past zero, and the axis would start far in front of it.
    points: points.map((point): Point => [Math.max(0, Math.min(1, point.x)), -point[key]]),
  });
  const ideal = [...line('', '', upper, 'ideal').points, null, ...line('', '', lower, 'ideal').points];
  return {
    title: 'Pressure',
    x: 'along the chord',
    y: '−Cp, suction is up',
    lines: [line('Above', 'above', upper), line('Below', 'below', lower), { name: 'No friction', color: 'quiet', isDashed: true, points: ideal }],
  };
}
