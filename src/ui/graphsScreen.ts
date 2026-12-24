import type { Design } from '../core/design.ts';
import type { SweepPoint } from '../core/performance.ts';
import { radToDeg } from '../core/units.ts';
import { graphsOf } from '../workers/graphs.ts';
import type { GraphData } from '../workers/graphs.worker.ts';
import { chart } from './chartBox.ts';
import { button, el } from './dom.ts';
import { download } from './files.ts';
import { describePoint, loadChartSpec, loadCsv, signed, SWEEP_CHARTS, sweepChart, sweepCsv } from './graphs.ts';
import { loadTable } from './loadTable.ts';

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
