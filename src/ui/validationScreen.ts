import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { button, el } from './dom.ts';
import { onThemeChange, styleOf } from '../theme.ts';
// Written by src/core/xflr5Compare.test.ts, so no result on this page is typed by hand.
import data from './validationData.json';

const HEIGHT = 210;

export interface ValidationScreen {
  element: HTMLElement;
  open(): void;
}

/** A real airplane in XFLR5 and here, why they differ, and what the model cannot do. */
export function createValidationScreen(onEdit: () => void): ValidationScreen {
  const { airplane, totals, points, controls } = data;
  const back = button('Back to the editor', () => close());
  const element = el(
    'section',
    { className: 'page validation', hidden: true, ariaLabel: 'Validation' },
    el(
      'div',
      { className: 'page-body' },
      el('div', { className: 'page-head' }, el('h2', {}, 'Wingmesh against XFLR5'), back),
      el(
        'p',
        {},
        'A ',
        el('a', { href: 'https://martinsvitek.com/projects/rc-plane/', target: '_blank', rel: 'noopener' }, 'real RC airplane'),
        ` computed in both: span ${mm(airplane.span, 0)}, ${(1000 * airplane.mass).toFixed(0)} g, CG at ${mm(airplane.centerOfGravity, 0)}, ` +
          `${airplane.speed} m/s, without friction. This compares two calculations, not a calculation with a flight.`,
      ),

      el('h3', {}, 'In short'),
      table(
        ['', 'XFLR5', 'Wingmesh', 'Difference', 'Finer check'],
        [
          row('Lift for one degree', ({ slope }) => slope, (value) => fixed(value, 4), relative),
          row('Lift at 0°, CL', ({ CL }) => CL, (value) => fixed(value, 3), relative),
          row('Pitching moment at 0°, Cm', ({ Cm }) => Cm, (value) => fixed(value, 3), (ours, theirs) => signed(ours - theirs, 3)),
          row('Neutral point', ({ neutralPoint }) => neutralPoint, (value) => mm(value, 1), (ours, theirs) => `${signed(1000 * (ours - theirs), 1)} mm`),
          row('Static margin', ({ staticMargin }) => staticMargin, percent, (ours, theirs) => `${signed(100 * (ours - theirs), 1)} points`),
        ],
      ),
      el(
        'ul',
        {},
        el('li', {}, 'The finer check is the method of XFLR5 written again, with a finer mesh. On the original mesh it gives the same numbers as XFLR5.'),
        el('li', {}, 'Lift: XFLR5 has too few strips along the span, and its vortices leave the curved wing straight back instead of following it.'),
        el('li', {}, `Moment: ${airplane.chordwisePanels} flat panels along the chord make the airfoil in XFLR5 less curved than it is.`),
      ),

      el('h3', {}, 'At every angle'),
      el(
        'div',
        { className: 'page-charts' },
        chart('Lift, CL', 'CL', 2),
        chart('Induced drag, CDi', 'CDi', 3),
        chart('Pitching moment about the CG, Cm', 'Cm', 3),
      ),
      el(
        'details',
        {},
        el('summary', {}, `All ${points.length} angles`),
        table(
          ['Angle', 'CL XFLR5', 'CL Wingmesh', 'CDi XFLR5', 'CDi Wingmesh', 'Cm XFLR5', 'Cm Wingmesh'],
          points.map(({ alpha, xflr5, wingmesh }) => [
            `${fixed(alpha, 0)}°`,
            fixed(xflr5.CL, 3),
            fixed(wingmesh.CL, 3),
            fixed(xflr5.CDi, 4),
            fixed(wingmesh.CDi, 4),
            fixed(xflr5.Cm, 3),
            fixed(wingmesh.Cm, 3),
          ]),
        ),
      ),

      el('h3', {}, 'Controls'),
      el('p', {}, 'From an older airplane, where XFLR5 has another airfoil for every deflection.'),
      table(
        ['Change from neutral', 'XFLR5', 'Wingmesh', 'Difference', 'Wingmesh against the finer check'],
        controls.map(({ name, coefficient, xflr5, wingmesh, alone }) => [
          `${name}, ${coefficient}`,
          fixed(xflr5, 3),
          fixed(wingmesh, 3),
          relative(wingmesh, xflr5),
          relative(alone.wingmesh, alone.finer),
        ]),
      ),
      el(
        'ul',
        {},
        el('li', {}, 'In XFLR5 the vortices go straight back, off the turned control. That makes it too strong. In the finer check they follow the surface.'),
        el('li', {}, 'Ailerons are a little too strong in Wingmesh too. It does not see the gap that opens at the end of a turned aileron.'),
      ),

      el('h3', {}, 'What the model cannot do'),
      el(
        'ul',
        {},
        ...LIMITS.map(([what, text]) => el('li', {}, el('strong', {}, `${what}. `), text)),
      ),
    ),
  );

  function row(
    name: string,
    read: (of: (typeof totals)['wingmesh']) => number,
    show: (value: number) => string,
    difference: (ours: number, theirs: number) => string,
  ): string[] {
    const [theirs, ours, finer] = [totals.xflr5, totals.wingmesh, totals.finer].map(read);
    return [name, show(theirs), show(ours), difference(ours, theirs), show(finer)];
  }

  function close(): void {
    element.hidden = true;
    onEdit();
  }
  document.addEventListener('keydown', (event) => {
    if (!element.hidden && event.key === 'Escape') close();
  });

  return {
    element,
    open() {
      element.hidden = false;
      element.scrollTop = 0;
      back.focus();
    },
  };
}

const LIMITS: [what: string, text: string][] = [
  ['A real flight', 'Nothing here has been compared with one yet.'],
  ['Sideways stability', 'Not compared. The project from XFLR5 has no stability analysis.'],
  ['Fuselage', 'The air does not see it. It moves the real neutral point forward, so the real static margin is smaller.'],
  ['Stall', 'The stall speed is an estimate from the first strip that stalls. After it the simulator only guesses.'],
  ['Small sizes', 'At low speed and small chord the real lift slope is lower and the controls are clearly weaker.'],
  ['Propeller', 'Its wind over the tail and its torque are missing.'],
];

const mm = (value: number, digits: number) => `${(1000 * value).toFixed(digits)} mm`;
const percent = (value: number) => `${(100 * value).toFixed(1)} %`;
const fixed = (value: number, digits: number) => value.toFixed(digits).replace('-', '−');
/** With a sign, and without "-0.0". */
function signed(value: number, digits: number): string {
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text;
  return `${value < 0 ? '−' : '+'}${text}`;
}
const relative = (ours: number, theirs: number) => `${signed(100 * (ours / theirs - 1), 1)} %`;

function table(header: string[], rows: string[][]): HTMLElement {
  return el(
    'div',
    { className: 'page-table' },
    el(
      'table',
      {},
      el('thead', {}, el('tr', {}, ...header.map((text) => el('th', { scope: 'col' }, text)))),
      el('tbody', {}, ...rows.map(([name, ...cells]) => el('tr', {}, el('th', { scope: 'row' }, name), ...cells.map((text) => el('td', {}, text))))),
    ),
  );
}

/** Points of XFLR5 on the line of Wingmesh. */
function chart(title: string, key: 'CL' | 'CDi' | 'Cm', digits: number): HTMLElement {
  const host = el('div');
  const value = (_: uPlot, number: number | null) => (number == null ? '' : fixed(number, digits + 1));
  const axis: uPlot.Axis = {
    stroke: () => styleOf('quiet'),
    font: '11px system-ui, sans-serif',
    grid: { stroke: () => styleOf('chart-grid'), width: 1 },
    ticks: { show: false },
  };
  const plot = new uPlot(
    {
      width: 300,
      height: HEIGHT,
      scales: { x: { time: false } },
      axes: [
        { ...axis, size: 24, values: (_, ticks) => ticks.map((tick) => `${fixed(tick, 0)}°`) },
        { ...axis, size: 46, values: (_, ticks) => ticks.map((tick) => fixed(tick, digits)) },
      ],
      series: [
        { label: 'At', value: (_, x: number | null) => (x == null ? '' : `${fixed(x, 0)}°`) },
        { label: 'Wingmesh', stroke: () => styleOf('wing'), width: 2, points: { show: false }, value },
        { label: 'XFLR5', stroke: () => styleOf('xflr5'), paths: () => null, points: { show: true, size: 7, fill: () => styleOf('xflr5') }, value },
      ],
      cursor: { y: false, drag: { x: false, y: false } },
      legend: { markers: { stroke: () => 'var(--wing)' } }, // the styles draw the one of XFLR5
    },
    [
      data.points.map(({ alpha }) => alpha),
      data.points.map(({ wingmesh }) => wingmesh[key]),
      data.points.map(({ xflr5 }) => xflr5[key]),
    ],
    host,
  );
  onThemeChange(() => plot.redraw());
  new ResizeObserver(([{ contentRect }]) => {
    if (contentRect.width > 0) plot.setSize({ width: contentRect.width, height: HEIGHT });
  }).observe(host);
  return el('section', { className: 'chart' }, el('h4', {}, title), host);
}
