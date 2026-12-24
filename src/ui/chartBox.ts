import { button, el } from './dom.ts';
import { savePicture } from './files.ts';
import { type ChartSpec, frameFor, lineChart, MARGIN } from './lineChart.ts';
import { path, type Point, tag } from './svg.ts';

const HEIGHT = 230;
/** Size of a saved picture. It has three times as many pixels. */
const PICTURE = { width: 480, height: 320 };

export interface ChartBox {
  element: HTMLElement;
  /** Fits the chart to its place. Nothing happens when the width is the same. */
  draw(): void;
  /** Marks one point of the first line. */
  mark(index: number | null): void;
  /** Shows other lines. */
  change(spec: ChartSpec): void;
}

/** A chart as wide as its place. `onPick` gets the number of the nearest point under the pointer. */
export function chart(first: ChartSpec, owner: { name: string }, onPick?: (index: number | null) => void): ChartBox {
  let spec = first;
  const host = el('div', { className: 'graph' });
  const picture = () => savePicture(owner, spec.title, lineChart(spec, PICTURE), PICTURE);
  const element = el('section', { className: 'graph-box' }, host, button('Save PNG', () => void picture(), spec.title));
  let size = { width: 0, height: HEIGHT };
  let marked: number | null = null;

  const place = (index: number): Point | null => {
    const point = spec.lines[0].points[index];
    const { x, y } = frameFor(spec, size);
    return point && [x.at(point[0]), y.at(point[1])];
  };
  function mark(index: number | null): void {
    marked = index;
    host.querySelector('.graph-mark')?.remove();
    const at = index === null ? null : place(index);
    if (!at) return;
    const line = tag('path', { d: path([[at[0], MARGIN.top], [at[0], size.height - MARGIN.bottom]]), style: 'stroke:var(--quiet)' });
    const dot = tag('circle', { cx: at[0], cy: at[1], r: 4, style: 'fill:var(--wing)' });
    host.firstElementChild?.insertAdjacentHTML('beforeend', tag('g', { class: 'graph-mark' }, line, dot));
  }
  function show(): void {
    if (size.width === 0) return;
    host.innerHTML = lineChart(spec, size);
    mark(marked);
  }
  function draw(): void {
    const width = Math.floor(host.clientWidth);
    if (width === 0 || width === size.width) return;
    size = { width, height: HEIGHT };
    show();
  }

  if (onPick) {
    host.onpointermove = ({ clientX, clientY }) => {
      const box = host.getBoundingClientRect();
      const places = spec.lines[0].points.map((_, i) => place(i));
      // Along a line over an angle only the angle counts, on the polar both do.
      const isPolar = spec.x === 'CD';
      const distances = places.map((at) => (at ? Math.hypot(at[0] - clientX + box.left, isPolar ? at[1] - clientY + box.top : 0) : Infinity));
      onPick(distances.indexOf(Math.min(...distances)));
    };
    host.onpointerleave = () => onPick(null);
  }
  return {
    element,
    draw,
    mark,
    change(next) {
      spec = next;
      show();
    },
  };
}
