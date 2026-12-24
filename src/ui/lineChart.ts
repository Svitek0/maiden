import { label, path, type Point, svg, tag } from './svg.ts';

// Line charts that can be saved and printed. uPlot draws pixels, which are blurred on paper.

export interface Line {
  name: string;
  /** CSS variable with the color. */
  color: string;
  isDashed?: boolean;
  points: readonly (Point | null)[];
}

export interface ChartSpec {
  title: string;
  /** What is on the axes. */
  x: string;
  y: string;
  lines: readonly Line[];
  /** The axis along x begins at zero, so a line from the corner touches the polar at the best glide. */
  fromZero?: boolean;
  /** A flight worth noticing. */
  dot?: Point | null;
}

export interface ChartSize {
  width: number;
  height: number;
}

/** Around the area with the lines. */
export const MARGIN = { top: 44, right: 12, bottom: 32, left: 46 };
const LETTER = 11;
/** Rough width of a letter, to put the names of the lines next to each other. */
const LETTER_WIDTH = 5.6;

/** Round numbers that cover the range, about `count` steps. */
export function ticksFor(low: number, high: number, count: number): number[] {
  const rough = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((size) => size * power).find((size) => size >= rough * 0.999)!;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(10)));
}

/** As many decimals as the step between ticks needs, and a real minus. */
export function tickText(value: number, step: number): string {
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return value.toFixed(digits).replace('-', '−');
}

/** Turns values into places in the drawing. */
export interface Frame {
  x: { ticks: number[]; at: (value: number) => number };
  y: { ticks: number[]; at: (value: number) => number };
}

export function frameFor({ lines, fromZero }: ChartSpec, { width, height }: ChartSize): Frame {
  const points = lines.flatMap((line) => line.points).filter((point) => point !== null);
  const axis = (index: 0 | 1, count: number, start: number, end: number) => {
    const values = points.map((point) => point[index]);
    const [low, high] = [Math.min(...values, ...(fromZero && index === 0 ? [0] : [])), Math.max(...values)];
    const ticks = ticksFor(low, high > low ? high : low + 1, count);
    const [first, last] = [ticks[0], ticks[ticks.length - 1]];
    return { ticks, at: (value: number) => start + ((value - first) / (last - first)) * (end - start) };
  };
  return {
    x: axis(0, Math.max(3, Math.round(width / 70)), MARGIN.left, width - MARGIN.right),
    y: axis(1, Math.max(3, Math.round(height / 45)), height - MARGIN.bottom, MARGIN.top),
  };
}

export function lineChart(spec: ChartSpec, size: ChartSize): string {
  const frame = frameFor(spec, size);
  const { x, y } = frame;
  const { width, height } = size;
  const quiet = { style: 'fill:var(--quiet)' };
  const step = ({ ticks }: Frame['x']) => ticks[1] - ticks[0];
  const across = (value: number) => path([[x.at(value), MARGIN.top], [x.at(value), height - MARGIN.bottom]]);
  const along = (value: number) => path([[MARGIN.left, y.at(value)], [width - MARGIN.right, y.at(value)]]);
  const hasZero = ({ ticks }: Frame['x']) => ticks[0] < 0 && ticks[ticks.length - 1] > 0;
  const grid = [...x.ticks.map(across), ...y.ticks.map(along)].join('');
  const zeros = [...(hasZero(x) ? [across(0)] : []), ...(hasZero(y) ? [along(0)] : [])].join('');

  return svg(
    width,
    height,
    `${spec.title}, ${spec.y} against ${spec.x}`,
    tag(
      'g',
      { 'font-family': 'system-ui, sans-serif', 'font-size': LETTER },
      label(spec.title, 0, 13, { 'font-size': 13, 'font-weight': 600, style: 'fill:var(--ink)' }),
      label(spec.y, 0, MARGIN.top - 10, quiet),
      label(spec.x, width - MARGIN.right, height - 3, { 'text-anchor': 'end', ...quiet }),
      spec.lines.length > 1 || spec.lines.some(({ isDashed }) => isDashed) ? names(spec.lines, width - MARGIN.right) : '',
      tag('path', { d: grid, fill: 'none', 'stroke-width': 1, style: 'stroke:var(--chart-grid)' }),
      zeros && tag('path', { d: zeros, fill: 'none', 'stroke-width': 1, style: 'stroke:var(--quiet)' }),
      ...x.ticks.map((value) =>
        label(tickText(value, step(x)), x.at(value), height - MARGIN.bottom + 14, { 'text-anchor': 'middle', ...quiet }),
      ),
      ...y.ticks.map((value) =>
        label(tickText(value, step(y)), MARGIN.left - 6, y.at(value) + 4, { 'text-anchor': 'end', ...quiet }),
      ),
      ...spec.lines.map(({ points, color, isDashed }) =>
        tag('path', {
          d: path(points.map((point) => point && [x.at(point[0]), y.at(point[1])])),
          fill: 'none',
          'stroke-width': isDashed ? 1.5 : 2,
          'stroke-linejoin': 'round',
          ...(isDashed ? { 'stroke-dasharray': '5 4' } : {}),
          style: `stroke:var(--${color})`,
        }),
      ),
      spec.dot
        ? tag('circle', { cx: x.at(spec.dot[0]), cy: y.at(spec.dot[1]), r: 4.5, 'stroke-width': 2, style: 'fill:var(--handle);stroke:var(--sheet)' })
        : '',
    ),
  );
}

/** Names of the lines, each after a piece of its line, in the corner above the chart. */
function names(lines: readonly Line[], right: number): string {
  let x = right;
  return [...lines]
    .reverse()
    .map(({ name, color, isDashed }, i) => {
      x -= name.length * LETTER_WIDTH + 20 + (i > 0 ? 14 : 0);
      const sample = tag('path', {
        d: path([[x, MARGIN.top - 14], [x + 15, MARGIN.top - 14]]),
        'stroke-width': 2,
        ...(isDashed ? { 'stroke-dasharray': '5 4' } : {}),
        style: `stroke:var(--${color})`,
      });
      return sample + label(name, x + 20, MARGIN.top - 10, { style: 'fill:var(--quiet)' });
    })
    .join('');
}
