import type { Design } from '../core/design.ts';
import type { SweepPoint } from '../core/performance.ts';
import { radToDeg } from '../core/units.ts';
import { graphsOf } from '../workers/graphs.ts';
import type { GraphData } from '../workers/graphs.worker.ts';
import { button, el } from './dom.ts';
import { download, savePicture } from './files.ts';
import { describePoint, loadChartSpec, loadCsv, signed, SWEEP_CHARTS, sweepChart, sweepCsv } from './graphs.ts';
import { type ChartSpec, frameFor, lineChart, MARGIN } from './lineChart.ts';
import { loadTable } from './loadTable.ts';
import { path, type Point, tag } from './svg.ts';

const HEIGHT = 230;
/** Size of a saved picture. It has three times as many pixels. */
const PICTURE = { width: 480, height: 320 };

export interface GraphsScreen {
  element: HTMLElement;
  open(design: Design): void;
}

/** The airplane at every angle of attack, as in XFLR5, and the lift along its span. */
export function createGraphsScreen(onEdit: () => void): GraphsScreen {
  const back = button('Back to the editor', () => close());
  const content = el('div');
  const element = el(
    'section',
    { className: 'page graphs', hidden: true, ariaLabel: 'Graphs' },
    el('div', { className: 'page-body' }, el('div', { className: 'page-head' }, el('h2', {}, 'Graphs'), back), content),
  );
  /** Charts on the screen now. */
  let redraw: (() => void)[] = [];
  const observer = new ResizeObserver(() => redraw.forEach((draw) => draw()));
  observer.observe(content);

  function show(design: Design, data: GraphData): void {
    const { sweep } = data;
    const { points, released } = sweep;
    const readout = el('p', { className: 'graphs-readout' });
    const rest = released ? `Stick released: ${describePoint(released)}` : 'It does not fly by itself with the stick released.';
    const charts = SWEEP_CHARTS.map((name) => chart(sweepChart(name, sweep), design, (index) => pick(index)));
    /** All charts show the same angle at once. */
    function pick(index: number | null): void {
      for (const { mark } of charts) mark(index);
      readout.textContent = index === null ? rest : `At ${describePoint(points[index])}`;
      readout.classList.toggle('has-dot', index === null && released !== null);
    }
    pick(null);
    const table = loadTable({ wing: data.wing, tail: data.tail, level: data }, design.wing.span);
    const load = chart(loadChartSpec(table), design);
    redraw = [...charts, load].map(({ draw }) => draw);
    const save = (what: string, text: string) => button('Save CSV', () => download(design, `${what}.csv`, text, 'text/csv'));

    content.replaceChildren(
      el(
        'p',
        {},
        `${design.name} held at one angle after another, as in a wind tunnel, at ${sweep.speed.toFixed(1)} m/s with the elevator in neutral. ` +
          'The angle is that of the fuselage. The curves end where a part of the wing stalls.',
      ),
      el('div', { className: 'graphs-bar' }, readout, save('polar', sweepCsv(sweep))),
      el('div', { className: 'page-charts' }, ...charts.map(({ element }) => element)),
      details(points),
      el('h3', {}, 'Level flight'),
      el('div', { className: 'graphs-bar' }, el('p', {}, `At ${sweep.speed.toFixed(1)} m/s.`), save('span', loadCsv(table))),
      load.element,
    );
    redraw.forEach((draw) => draw());
  }

  function close(): void {
    element.hidden = true;
    redraw = [];
    content.replaceChildren();
    onEdit();
  }
  document.addEventListener('keydown', (event) => {
    if (!element.hidden && event.key === 'Escape') close();
  });

  return {
    element,
    open(design) {
      element.hidden = false;
      element.scrollTop = 0;
      back.focus();
      content.replaceChildren(el('p', {}, 'Computing…'));
      graphsOf(design).then(
        (data) => !element.hidden && show(design, data),
        (error: unknown) => content.replaceChildren(el('p', { role: 'alert' }, error instanceof Error ? error.message : String(error))),
      );
    },
  };
}

/** A chart as wide as its place. `onPick` gets the number of the nearest point under the pointer. */
function chart(spec: ChartSpec, design: Design, onPick?: (index: number | null) => void) {
  const host = el('div', { className: 'graph' });
  const picture = () => savePicture(design, spec.title, lineChart(spec, PICTURE), PICTURE);
  const element = el('section', { className: 'graph-box' }, host, button('Save PNG', () => void picture(), spec.title));
  const { points } = spec.lines[0];
  let size = { width: 0, height: HEIGHT };
  let marked: number | null = null;

  const place = (index: number): Point | null => {
    const point = points[index];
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
  function draw(): void {
    const width = Math.floor(host.clientWidth);
    if (width === 0 || width === size.width) return;
    size = { width, height: HEIGHT };
    host.innerHTML = lineChart(spec, size);
    mark(marked);
  }

  if (onPick) {
    host.onpointermove = ({ clientX, clientY }) => {
      const box = host.getBoundingClientRect();
      const places = points.map((_, i) => place(i));
      // Along a line over an angle only the angle counts, on the polar both do.
      const isPolar = spec.x === 'CD';
      const distances = places.map((at) => (at ? Math.hypot(at[0] - clientX + box.left, isPolar ? at[1] - clientY + box.top : 0) : Infinity));
      onPick(distances.indexOf(Math.min(...distances)));
    };
    host.onpointerleave = () => onPick(null);
  }
  return { element, draw, mark };
}

/** The same numbers for those who cannot see the charts or want to copy them. */
function details(points: readonly SweepPoint[]): HTMLElement {
  const whole = points.filter(({ alpha }) => Math.abs(radToDeg(alpha) - Math.round(radToDeg(alpha))) < 1e-6);
  return el(
    'details',
    {},
    el('summary', {}, 'All angles'),
    el(
      'div',
      { className: 'page-table' },
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, ...['Angle', 'CL', 'CD', 'CD induced', 'Cm', 'CL / CD'].map((name) => el('th', { scope: 'col' }, name)))),
        el(
          'tbody',
          {},
          ...whole.map(({ alpha, CL, CD, CDi, Cm }) =>
            el(
              'tr',
              {},
              el('th', { scope: 'row' }, `${signed(radToDeg(alpha), 0)}°`),
              ...[signed(CL, 3), signed(CD, 4), signed(CDi, 4), signed(Cm, 3), signed(CL / CD, 1)].map((cell) => el('td', {}, cell)),
            ),
          ),
        ),
      ),
    ),
  );
}
