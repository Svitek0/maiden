import type { Advice } from '../core/advice.ts';
import { airfoilName } from '../core/airfoils.ts';
import type { Design } from '../core/design.ts';
import { TRAVEL } from '../core/flight.ts';
import type { Performance } from '../core/performance.ts';
import { kgPerM2ToGPerDm2, kgToG, mToMm, radToDeg } from '../core/units.ts';
import { graphsOf } from '../workers/graphs.ts';
import type { GraphData } from '../workers/graphs.worker.ts';
import { button, el } from './dom.ts';
import { signed, SWEEP_CHARTS, sweepChart } from './graphs.ts';
import { lineChart } from './lineChart.ts';
import { threeViews } from './threeViews.ts';

export interface SheetScreen {
  element: HTMLElement;
  open(design: Design): void;
}

/** The airplane on one A4 page. The browser prints it or saves it as PDF. */
export function createSheetScreen(onEdit: () => void): SheetScreen {
  const back = button('Back to the editor', () => close());
  const print = button('Print or save as PDF', () => window.print());
  print.className = 'main';
  const page = el('article', { className: 'paper sheet' });
  const element = el(
    'section',
    { className: 'sheet-screen', hidden: true, ariaLabel: 'Design sheet' },
    el('div', { className: 'sheet-bar' }, print, back),
    page,
  );
  const titleOfPage = document.title;

  function close(): void {
    element.hidden = true;
    document.title = titleOfPage;
    onEdit();
  }
  /** A phone is narrower than the paper. The print does not use this. */
  const fit = () => {
    page.style.setProperty('--fit', '1');
    page.style.setProperty('--fit', String(Math.min(1, element.clientWidth / page.offsetWidth)));
  };
  window.addEventListener('resize', () => {
    if (!element.hidden) fit();
  });
  document.addEventListener('keydown', (event) => {
    if (!element.hidden && event.key === 'Escape') close();
  });

  return {
    element,
    open(design) {
      element.hidden = false;
      element.scrollTop = 0;
      fit();
      // The browser offers the title as the name of the PDF.
      document.title = design.name;
      print.disabled = true;
      print.focus();
      page.replaceChildren(el('p', {}, 'Computing…'));
      graphsOf(design).then(
        (data) => {
          page.replaceChildren(...contents(design, data, new Date()));
          print.disabled = false;
        },
        (error: unknown) => page.replaceChildren(el('p', { role: 'alert' }, error instanceof Error ? error.message : String(error))),
      );
    },
  };
}

/** Size of the drawing on the paper [mm]. */
const DRAWING = { width: 114, height: 116 };
const CHART = { width: 330, height: 164 };

function contents(design: Design, { sweep, performance, advice }: GraphData, date: Date): HTMLElement[] {
  const { drawing, scale } = threeViews(design, performance.centerOfGravity, DRAWING.width, DRAWING.height);
  const views = el('div', { className: 'sheet-views' });
  views.innerHTML = drawing;
  const { beside, below } = tables(design, performance);
  const charts = SWEEP_CHARTS.map((name) => {
    const box = el('div');
    box.innerHTML = lineChart(sweepChart(name, sweep), CHART);
    return box;
  });
  return [
    el(
      'header',
      { className: 'sheet-head' },
      el('h1', {}, design.name),
      el('p', {}, `Scale 1:${scale}, millimetres. ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`),
    ),
    el(
      'div',
      { className: 'sheet-top' },
      el('div', {}, views, el('div', { className: 'sheet-below' }, ...below.map(tableOf))),
      el('div', {}, ...beside.map(tableOf)),
    ),
    el('div', { className: 'sheet-charts' }, ...charts),
    el(
      'footer',
      { className: 'sheet-foot' },
      ...advice.map(({ text }: Advice) => el('p', {}, el('strong', {}, text))),
      el(
        'p',
        {},
        `Graphs at ${sweep.speed.toFixed(1)} m/s with the elevator in neutral${sweep.released ? ', the dot is the stick released' : ''}. Estimates without the fuselage.`,
      ),
    ),
  ];
}

export interface Table {
  title: string;
  rows: [name: string, value: string][];
}

/** Numbers that somebody who builds the airplane needs. */
export function tables(design: Design, performance: Performance): Record<'beside' | 'below', Table[]> {
  const { wing, tail, fin, parts } = design;
  const mm = (value: number) => `${mToMm(value).toFixed(0)} mm`;
  const deg = (value: number) => `${signed(radToDeg(value), 1)}°`;
  const chords = ({ rootChord, tipChord }: { rootChord: number; tipChord: number }) => `${mToMm(rootChord).toFixed(0)} / ${mm(tipChord)}`;
  const percent = (value: number) => `${signed(100 * value, 0)} %`;
  const { balance, dynamics, stall } = performance;
  const area = (wing.span * (wing.rootChord + wing.tipChord)) / 2;
  const aileron = wing.aileron;
  const beside: Table[] = [
    {
      title: 'Wing',
      rows: [
        ['Airfoil', airfoilName(wing.airfoil)],
        ['Root / tip chord', chords(wing)],
        ['Area', `${(100 * area).toFixed(1)} dm²`],
        ['Sweep / dihedral', `${deg(wing.sweep)} / ${deg(wing.dihedral)}`],
        ['Incidence root / tip', `${deg(wing.incidence)} / ${deg(wing.incidence + wing.twist)}`],
        ...(aileron
          ? ([
              [tail ? 'Ailerons, of chord' : 'Elevons, of chord', percent(1 - aileron.hinge)],
              ['From the middle', `${mToMm((aileron.from * wing.span) / 2).toFixed(0)} to ${mm((aileron.to * wing.span) / 2)}`],
            ] as Table['rows'])
          : []),
      ],
    },
    ...(tail
      ? [
          {
            title: 'Horizontal tail',
            rows: [
              ['Airfoil', airfoilName(tail.airfoil)],
              ['Span', mm(tail.span)],
              ['Root / tip chord', chords(tail)],
              ['Incidence', deg(tail.incidence)],
              ['Elevator, of chord', percent(1 - tail.hinge)],
              ['Elevator in neutral', deg(design.elevatorNeutral)],
            ] as Table['rows'],
          },
        ]
      : []),
    ...(fin
      ? [
          {
            title: fin.place === 'wingtips' ? 'Fins on the wing tips' : 'Fin',
            rows: [
              ['Height', mm(fin.height)],
              ['Root / tip chord', chords(fin)],
              ...(fin.place === 'fuselage' ? ([['Rudder, of chord', percent(1 - fin.hinge)]] as Table['rows']) : []),
            ] as Table['rows'],
          },
        ]
      : []),
    {
      title: 'Balance and flight',
      rows: [
        ['Mass', `${kgToG(performance.mass).toFixed(0)} g`],
        ['Wing loading', `${kgPerM2ToGPerDm2(performance.wingLoading).toFixed(1)} g/dm²`],
        ['CG behind the wing root', mm(performance.centerOfGravity[0])],
        ['Neutral point', mm(performance.neutralPoint)],
        ['Static margin', `${signed(100 * performance.staticMargin, 1)} %`],
        ['Stall speed', `${stall.speed.toFixed(1)} m/s`],
        ['Stick released', balance.kind === 'flies' ? `${balance.speed.toFixed(1)} m/s` : balance.kind],
        ...(dynamics ? ([['Glide ratio', dynamics.glideRatio.toFixed(1)]] as Table['rows']) : []),
      ],
    },
  ];
  const below: Table[] = [
    {
      title: 'Equipment, from the wing root',
      rows: parts.map(({ name, mass, position }) => [name, `${kgToG(mass).toFixed(0)} g at ${signed(mToMm(position[0]), 0)} mm`]),
    },
    {
      title: 'Full stick in the simulator',
      rows: [
        ...(tail || aileron ? ([['Elevator', `± ${radToDeg(TRAVEL.elevator).toFixed(0)}°`]] as Table['rows']) : []),
        ...(aileron ? ([['Ailerons', `± ${radToDeg(TRAVEL.aileron).toFixed(0)}°`]] as Table['rows']) : []),
        ...(fin?.place === 'fuselage' ? ([['Rudder', `± ${radToDeg(TRAVEL.rudder).toFixed(0)}°`]] as Table['rows']) : []),
      ],
    },
  ];
  return { beside, below: below.filter(({ rows }) => rows.length > 0) };
}

const tableOf = ({ title, rows }: Table): HTMLElement =>
  el(
    'table',
    {},
    el('caption', {}, title),
    el('tbody', {}, ...rows.map(([name, value]) => el('tr', {}, el('th', { scope: 'row' }, name), el('td', {}, value)))),
  );
