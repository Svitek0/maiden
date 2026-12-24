import {
  type Airfoil,
  type AirfoilId,
  airfoilIds,
  airfoilName,
  ALPHAS_DEG,
  type Contour,
  contourOf,
  datFile,
  polarAt,
  REYNOLDS,
} from '../core/airfoils.ts';
import type { Design } from '../core/design.ts';
import { outlineOfContour } from '../core/foil/outline.ts';
import type { FoilPicture } from '../core/foil/picture.ts';
import { ownAirfoil, type PolarRow } from '../core/foil/polar.ts';
import { parseDat, type Proportions, proportionsOf, reshape } from '../core/foil/shape.ts';
import { degToRad } from '../core/units.ts';
import { computePolars, FoilPainter } from '../workers/foilClient.ts';
import { chart, type ChartBox } from './chartBox.ts';
import { button, el, select } from './dom.ts';
import { download } from './files.ts';
import { describe, foilDrawing, pressureChart } from './foilDrawing.ts';
import type { ChartSpec, Line } from './lineChart.ts';
import type { Point } from './svg.ts';

export type FoilPart = 'wing' | 'tail' | 'fin';
const PART_NAMES: Record<FoilPart, string> = { wing: 'wing', tail: 'tail', fin: 'fin' };

export interface FoilScreen {
  element: HTMLElement;
  /** Starts with the airfoil of that part. `reynolds` belongs to the wing in level flight, null when it is not known. */
  open(design: Design, part: FoilPart, reynolds: number | null): void;
}

/** Angles on the charts, degrees. */
const SHOWN = [-8, 16] as const;
/** The polar is about the flight, a stalled airfoil would squeeze it into a corner. */
const MOST_DRAG = 0.08;
const CALM_AIR = 9;
const COMPARISON = 'https://github.com/Svitek0/wingmesh/blob/main/docs/validation-airfoil.md';
/** A slider moves many times a second. The polars wait until it stops [ms]. */
const PATIENCE = 500;

const SLIDERS: { key: keyof Proportions; label: string; range: readonly [number, number] }[] = [
  { key: 'thickness', label: 'Thickness', range: [3, 24] },
  { key: 'thicknessAt', label: 'Thickest at', range: [18, 50] },
  { key: 'camber', label: 'Camber', range: [0, 9] },
  { key: 'camberAt', label: 'Highest at', range: [20, 70] },
];

/** Shape of one airfoil, the air around it and its polars. The result goes on the airplane. */
export function createFoilScreen(onEdit: () => void, onUse: (part: FoilPart, airfoil: Airfoil) => void): FoilScreen {
  /** Where the shape comes from. `airfoil` is null for a file, which has no polars yet. */
  let base: { name: string; airfoil: Airfoil | null; contour: Contour; proportions: Proportions };
  let proportions: Proportions;
  let contour: Contour;
  let alpha = 4;
  let reynolds = 100_000;
  let critical = CALM_AIR;
  let picture: FoilPicture | null = null;
  let rows: (PolarRow | null)[] = [];
  let stopPolars = () => {};
  let patience = 0;

  const back = button('Back to the editor', () => close());
  const list = el('select', { ariaLabel: 'Airfoil' });
  const name = el('input', { type: 'text', maxLength: 60, ariaLabel: 'Name of the airfoil' });
  const problem = el('p', { className: 'message', role: 'alert', hidden: true });
  const reset = button('Original shape', () => reshapeTo(base.proportions));

  const drawing = el('div', { className: 'foil-drawing' });
  const numbers = el('dl', { className: 'foil-numbers', ariaLive: 'polite' });
  const words = el('p', { className: 'foil-words' });
  const caution = el('p', { className: 'caution' });

  const slider = (label: string, [least, most]: readonly [number, number], step: number, unit: string, onInput: (value: number) => void) => {
    const input = el('input', { type: 'range', min: String(least), max: String(most), step: String(step), ariaLabel: label });
    const output = el('output');
    input.oninput = () => onInput(input.valueAsNumber);
    return {
      element: el('label', {}, el('span', {}, label), input, output),
      show(value: number) {
        input.value = String(value);
        input.ariaValueText = output.textContent = `${value.toFixed(step < 1 ? 1 : 0)}${unit}`;
      },
    };
  };
  const shape = SLIDERS.map(({ key, label, range }) => ({
    key,
    ...slider(label, range, key === 'thickness' || key === 'camber' ? 0.1 : 1, ' %', (value) => reshapeTo({ ...proportions, [key]: value / 100 })),
  }));
  const angle = slider('Angle', [-8, 16], 0.5, '°', (value) => {
    alpha = value;
    angle.show(alpha);
    paint();
  });
  const speeds = select(
    REYNOLDS.map((value): [string, string] => [String(value), thousands(value)]),
    (value) => {
      reynolds = Number(value);
      paint();
      showPolars();
    },
  );
  const airs = select(
    [
      ['9', 'Calm'],
      ['7', 'Usual'],
      ['5', 'Rough'],
    ],
    (value) => {
      critical = Number(value);
      paint();
      startPolars();
    },
  );
  airs.title = 'Ncrit 9, 7 or 5. In rough air the layer turns turbulent sooner.';
  const hint = el('p', { className: 'foil-hint' });

  let pressure: ChartBox | null = null;
  let polars: ChartBox[] = [];
  const charts = el('div', { className: 'page-charts' });
  const progress = el('p', { role: 'status' });
  const saveCsv = button('Save CSV', () => download({ name: name.value }, 'polars.csv', polarsCsv(rows), 'text/csv'));
  const uses = el('div', { className: 'foil-uses' });

  const file = button('Open .dat', () => {
    const input = el('input', { type: 'file', accept: '.dat,.txt,text/plain' });
    input.onchange = () => {
      const chosen = input.files?.[0];
      void chosen?.text().then((text) => {
        try {
          const { name: title, contour: read } = parseDat(text, chosen.name.replace(/\.\w+$/, ''));
          start({ name: title, airfoil: null, contour: read });
        } catch (error) {
          problem.textContent = `The file was not opened. ${error instanceof Error ? error.message : ''}`;
          problem.hidden = false;
        }
      });
    };
    input.click();
  }, 'Points of an airfoil, for example from the UIUC database');

  const element = el(
    'section',
    { className: 'page foils', hidden: true, ariaLabel: 'Airfoils' },
    el(
      'div',
      { className: 'page-body' },
      el('div', { className: 'page-head' }, el('h2', {}, 'Airfoils'), back),
      el(
        'div',
        { className: 'foil-bar' },
        list,
        name,
        file,
        button('Save .dat', () => download({ name: name.value }, 'airfoil.dat', datFile(name.value, contour), 'text/plain')),
      ),
      problem,
      el(
        'div',
        { className: 'foil-top' },
        el('div', { className: 'trial' }, ...shape.map(({ element }) => element), reset),
        el(
          'div',
          { className: 'trial' },
          angle.element,
          el('label', { title: 'Speed times chord. It says how strong friction is.' }, el('span', {}, 'Reynolds'), speeds),
          el('label', {}, el('span', {}, 'Air'), airs),
          hint,
        ),
      ),
      drawing,
      el(
        'p',
        { className: 'foil-key' },
        el('span', { className: 'laminar' }, 'Calm layer'),
        el('span', { className: 'turbulent' }, 'Turbulent'),
        el('span', { className: 'separated' }, 'Came off'),
        'Thickness to scale.',
      ),
      numbers,
      words,
      caution,
      el('div', { className: 'foil-uses-bar' }, progress, uses),
      charts,
      el('div', { className: 'graphs-bar' }, el(
          'p',
          {},
          'Solved in your browser on the same principle as XFOIL. ',
          el('a', { href: COMPARISON, target: '_blank', rel: 'noopener' }, 'Compared with it'),
          ', not with a real wind tunnel.',
        ), saveCsv),
    ),
  );

  const observer = new ResizeObserver(() => {
    if (element.hidden) return;
    draw();
    for (const box of [pressure, ...polars]) box?.draw();
  });
  observer.observe(charts);

  const isChanged = () => SLIDERS.some(({ key }) => proportions[key] !== base.proportions[key]);

  function start(from: { name: string; airfoil: Airfoil | null; contour: Contour }): void {
    base = { ...from, proportions: proportionsOf(from.contour) };
    problem.hidden = true;
    name.value = base.name;
    showList();
    reshapeTo(base.proportions);
  }

  function showList(): void {
    const isTable = typeof base.airfoil === 'string';
    list.replaceChildren(
      ...(isTable ? [] : [el('option', { value: '' }, base.name)]),
      ...airfoilIds.map((id) => el('option', { value: id }, airfoilName(id))),
    );
    list.value = isTable ? (base.airfoil as AirfoilId) : '';
  }
  list.onchange = () => {
    const id = airfoilIds.find((one) => one === list.value);
    if (id) start({ name: airfoilName(id), airfoil: id, contour: contourOf(id) });
  };

  function reshapeTo(next: Proportions): void {
    const wasChanged = proportions !== undefined && name.value !== base.name;
    proportions = next;
    contour = isChanged() ? reshape(base.contour, proportions) : base.contour;
    for (const { key, show } of shape) show(100 * proportions[key]);
    reset.disabled = !isChanged();
    // A changed airfoil must not pretend to be the original. A name typed by the user stays.
    if (!wasChanged || name.value === `${base.name} mod`) name.value = isChanged() ? `${base.name} mod` : base.name;
    paint();
    startPolars();
  }

  /** Asks for the flow. The outline turns at once, the air follows. */
  function paint(): void {
    draw();
    painter.request({ contour, air: { reynolds, critical }, alpha: degToRad(alpha) });
    element.classList.add('is-late');
  }
  const painter = new FoilPainter((next) => {
    if (element.hidden) return;
    picture = next;
    element.classList.toggle('is-late', painter.isBusy);
    draw();
    if (pressure) pressure.element.style.visibility = picture ? '' : 'hidden'; // keeps its place
    if (!picture) {
      numbers.replaceChildren();
      words.textContent = 'No steady flow was found at this angle.';
      caution.textContent = 'The airfoil is most likely stalled.';
      return;
    }
    const { cl, cd, cm } = picture.result;
    numbers.replaceChildren(
      ...(
        [
          ['Lift, cl', cl.toFixed(2)],
          ['Drag, cd', cd.toFixed(4)],
          ['Lift / drag', (cl / cd).toFixed(0)],
          ['Moment, cm', cm.toFixed(3)],
        ] as const
      ).map(([term, value]) => el('div', {}, el('dt', {}, term), el('dd', {}, value.replace('-', '−')))),
    );
    const report = describe(picture);
    words.textContent = report.sentences.join(' ');
    caution.textContent = report.caution;
    const spec = pressureChart(picture);
    if (pressure) pressure.change(spec);
    else {
      pressure = chart(spec, { get name() { return name.value; } });
      charts.prepend(pressure.element);
      pressure.draw();
    }
  });

  function draw(): void {
    const width = Math.floor(drawing.clientWidth);
    if (width > 0) drawing.innerHTML = foilDrawing(outlineOfContour(contour), picture, degToRad(alpha), width);
  }

  function startPolars(): void {
    stopPolars();
    clearTimeout(patience);
    rows = REYNOLDS.map(() => null);
    showPolars();
    patience = window.setTimeout(() => {
      stopPolars = computePolars(
        contour,
        critical,
        reynolds,
        (index, row) => {
          rows[index] = row;
          showPolars();
        },
        (message) => (progress.textContent = `The polars were not computed. ${message}`),
      );
    }, PATIENCE);
  }

  /** The table has its own polar for calm air. Everything else needs the one that is computed here. */
  const isFromTable = () => typeof base.airfoil === 'string' && !isChanged() && critical === CALM_AIR;

  function showPolars(): void {
    const done = rows.filter((row) => row !== null).length;
    const isReady = done === rows.length;
    progress.textContent = isReady ? 'Polars are ready.' : `Computing polars, ${done} of ${rows.length}…`;
    for (const use of uses.querySelectorAll('button')) use.disabled = !isReady && !isFromTable();
    saveCsv.disabled = !isReady;
    if (done === 0) return; // the old curves stay until there are new ones
    const original = isChanged() || critical !== CALM_AIR ? base.airfoil : null;
    const specs = polarCharts(rows, reynolds, original);
    if (polars.length > 0) polars.forEach((box, i) => box.change(specs[i]));
    else {
      polars = specs.map((spec) => chart(spec, { get name() { return name.value; } }));
      charts.append(...polars.map((box) => box.element));
      polars.forEach((box) => box.draw());
    }
  }

  function close(): void {
    element.hidden = true;
    painter.stop();
    stopPolars();
    clearTimeout(patience);
    onEdit();
  }
  document.addEventListener('keydown', (event) => {
    if (!element.hidden && event.key === 'Escape') close();
  });

  return {
    element,
    open(design, part, level) {
      element.hidden = false;
      element.scrollTop = 0;
      back.focus();
      picture = null;
      hint.textContent = level ? `The wing flies at Reynolds ${thousands(Math.round(level / 1000) * 1000)} in level flight.` : '';
      if (level) {
        const distance = (value: number) => Math.abs(Math.log(value / level));
        reynolds = REYNOLDS.reduce((best, value) => (distance(value) < distance(best) ? value : best));
      }
      speeds.value = String(reynolds);
      airs.value = String(critical);
      angle.show(alpha);
      const parts = (['wing', 'tail', 'fin'] as const).filter((key) => design[key] !== null);
      uses.replaceChildren(
        ...parts.map((key) => {
          const use = button(`Use on the ${PART_NAMES[key]}`, () => {
            try {
              const airfoil = isFromTable() ? base.airfoil! : ownAirfoil(name.value.trim() || 'My airfoil', contour, rows as PolarRow[]);
              close();
              onUse(key, airfoil);
            } catch (error) {
              progress.textContent = error instanceof Error ? error.message : String(error);
            }
          });
          if (key === part) use.className = 'main';
          return use;
        }),
      );
      const airfoil = design[part]?.airfoil ?? design.wing.airfoil;
      start({ name: airfoilName(airfoil), airfoil, contour: contourOf(airfoil) });
    },
  };
}

const thousands = (value: number): string => `${Math.round(value / 1000)} 000`;

const COLORS = ['tail', 'wing', 'xflr5'];

/** Curves for the chosen Reynolds number and for a slower and a faster flight. */
function polarCharts(rows: readonly (PolarRow | null)[], reynolds: number, original: Airfoil | null): ChartSpec[] {
  const chosen = REYNOLDS.indexOf(reynolds);
  const middle = Math.min(REYNOLDS.length - 3, Math.max(2, chosen));
  const near = [middle - 2, middle, middle + 2].map((index) => (index === middle ? chosen : index));
  type Values = { cl: number; cd: number; cm: number };
  const lines = (pointOf: (alpha: number, values: Values) => Point | null): Line[] => {
    const curve = (valuesAt: (column: number, alpha: number) => Values | null) =>
      ALPHAS_DEG.map((alpha, column) => {
        const values = alpha >= SHOWN[0] && alpha <= SHOWN[1] ? valuesAt(column, alpha) : null;
        return values && pointOf(alpha, values);
      });
    const computed = near.flatMap((index, i): Line[] => {
      const row = rows[index];
      return row ? [{ name: `${REYNOLDS[index] / 1000}k`, color: COLORS[i], points: curve((column) => row[column]) }] : [];
    });
    if (original) {
      const points = curve((_, alpha) => polarAt(original, degToRad(alpha), reynolds));
      computed.push({ name: 'Original', color: 'quiet', isDashed: true, points });
    }
    return computed.filter(({ points }) => points.some((point) => point !== null));
  };
  return [
    { title: 'Lift', x: 'angle [°]', y: 'cl', lines: lines((alpha, { cl }) => [alpha, cl]) },
    { title: 'Polar', x: 'cd', y: 'cl', fromZero: true, lines: lines((_, { cl, cd }) => (cd > MOST_DRAG ? null : [cd, cl])) },
    { title: 'Moment', x: 'angle [°]', y: 'cm', lines: lines((alpha, { cm }) => [alpha, cm]) },
  ];
}

function polarsCsv(rows: readonly (PolarRow | null)[]): string {
  const lines = rows.flatMap((row, i) =>
    (row ?? []).flatMap((point, column) =>
      point
        ? [
            [
              REYNOLDS[i],
              ALPHAS_DEG[column],
              point.cl.toFixed(4),
              point.cd.toFixed(5),
              point.cm.toFixed(4),
              ...point.transition.map((x) => x.toFixed(3)),
            ].join(','),
          ]
        : [],
    ),
  );
  return ['reynolds,alpha_deg,cl,cd,cm,transition_above,transition_below', ...lines, ''].join('\n');
}
