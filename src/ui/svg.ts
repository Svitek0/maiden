// Drawings written as text. The same text goes on the screen, on paper and into a file, and it
// can be tested without a browser. Colors are CSS variables, so a drawing follows the theme.

type Attributes = Record<string, string | number>;

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escape = (text: string): string => text.replace(/[&<>"]/g, (sign) => ESCAPES[sign]);

/** A tenth of a pixel is enough, and the text stays short. */
export const round = (value: number): number => Math.round(value * 100) / 100 + 0;
const write = (value: string | number): string => (typeof value === 'number' ? String(round(value)) : escape(value));

/** An element with finished elements inside. */
export const tag = (name: string, attributes: Attributes, ...children: string[]): string =>
  `<${name}${Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${write(value)}"`)
    .join('')}>${children.join('')}</${name}>`;

export const label = (text: string, x: number, y: number, attributes: Attributes = {}): string =>
  tag('text', { x, y, ...attributes }, escape(text));

export type Point = readonly [x: number, y: number];

/** A line through the points, broken where one is missing. */
export function path(points: readonly (Point | null)[], isClosed = false): string {
  let isDrawing = false;
  const steps = points.map((point) => {
    const letter = isDrawing ? 'L' : 'M';
    isDrawing = point !== null;
    return point ? `${letter}${round(point[0])} ${round(point[1])}` : '';
  });
  return steps.join('') + (isClosed ? 'Z' : '');
}

/** A smooth curve through all the points (Catmull and Rom): in each of them it goes along the line between its neighbours. */
export function smoothPath(points: readonly Point[], isClosed = false): string {
  const last = points.length - 1;
  const slope = (i: number, axis: 0 | 1) => {
    const [before, after] = [Math.max(0, i - 1), Math.min(last, i + 1)];
    return (points[after][axis] - points[before][axis]) / (after - before);
  };
  const steps = points.slice(1).map((end, i) => {
    const start = points[i];
    const numbers = [start[0] + slope(i, 0) / 3, start[1] + slope(i, 1) / 3, end[0] - slope(i + 1, 0) / 3, end[1] - slope(i + 1, 1) / 3, ...end];
    return `C${numbers.map(round).join(' ')}`;
  });
  return `M${points[0].map(round).join(' ')}${steps.join('')}${isClosed ? 'Z' : ''}`;
}

/** The whole drawing. `width` and `height` are also its own units. */
export const svg = (width: number, height: number, title: string, ...children: string[]): string =>
  tag(
    'svg',
    { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${round(width)} ${round(height)}`, width, height, role: 'img', 'aria-label': title },
    ...children,
  );

/** Puts the values of CSS variables into the drawing, so that it can live outside of the page. */
export const withColors = (drawing: string, colorOf: (name: string) => string): string =>
  drawing.replace(/var\(--([a-z0-9-]+)\)/g, (_, name: string) => escape(colorOf(name)));
