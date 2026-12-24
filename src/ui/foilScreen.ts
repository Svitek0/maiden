import {
  type Airfoil,
  airfoilIds,
  airfoilName,
  ALPHAS_DEG,
  type Contour,
  contourOf,
  datFile,
  polarAt,
  REYNOLDS,
} from '../core/airfoils.ts';
import { nacaAirfoil, nacaShape } from '../core/foil/naca.ts';
import { outlineOfContour } from '../core/foil/outline.ts';
import type { FoilPicture } from '../core/foil/picture.ts';
import { borrowedAt, type PolarRow } from '../core/foil/polar.ts';
import { pull, pullPlaces, type Side } from '../core/foil/pull.ts';
import { noseRadius, parseDat, type Proportions, proportionsOf, reshape, tailAngle } from '../core/foil/shape.ts';
import { summaryOf } from '../core/foil/summary.ts';
import { degToRad, radToDeg } from '../core/units.ts';
import { computePolars, FoilPainter } from '../workers/foilClient.ts';
import { chart, type ChartBox } from './chartBox.ts';
import type { DesignStore } from './designStore.ts';
import { button, el, select } from './dom.ts';
import { download } from './files.ts';
import { describe, foilDrawing, foilIcon, placement, pressureChart } from './foilDrawing.ts';
import { CALM_AIR, type FoilLibrary, isReady, isSameAirfoil, isSameShape, type LibraryFoil, LONGEST_NAME } from './foilLibrary.ts';
import type { ChartSpec, Line } from './lineChart.ts';
import { type Point, tag } from './svg.ts';

export type FoilPart = 'wing' | 'tail' | 'fin';
const PARTS = ['wing', 'tail', 'fin'] as const;

export interface FoilScreen {
  element: HTMLElement;
  /** Opens the airfoil of one part, or with null the last one. `reynolds` belongs to the wing in level flight. */
  open(part: FoilPart | null, reynolds: number | null): void;
}

/** Something that can be chosen: from the table, made by the user, or only a part of the open design. */
interface Source {
  name: string;
  contour: Contour;
  /** Null while a new airfoil has no polars. */
  airfoil: Airfoil | null;
  /** Null when it cannot be changed. */
  foil: LibraryFoil | null;
}

type Values = { cl: number; cd: number; cm: number; transition?: readonly number[] };
type Row = readonly (Values | null)[];

/** Angles on the charts, degrees. */
const SHOWN = [-8, 16] as const;
/** The polar is about the flight, a stalled airfoil would squeeze it into a corner. */
const MOST_DRAG = 0.08;
const PATIENCE = 500;
/** A finger or a pointer this close takes the point [px]. */
const REACH = 22;
/** With Shift a point moves this much slower. */
const FINE = 0.2;

const SLIDERS: { key: keyof Proportions; label: string; range: readonly [number, number]; step: number }[] = [
  { key: 'thickness', label: 'Thickness', range: [3, 24], step: 0.1 },
  { key: 'thicknessAt', label: 'Thickest at', range: [15, 55], step: 1 },
  { key: 'camber', label: 'Camber', range: [0, 9], step: 0.1 },
  { key: 'camberAt', label: 'Highest at', range: [15, 75], step: 1 },
];

/** A workshop for airfoils: a list, a drawing whose points can be pulled, and the air around it. */
export function createFoilScreen(store: DesignStore, library: FoilLibrary, onEdit: () => void): FoilScreen {
  let current: Source;
  let compared: Source | null = null;
  /** The shape on the screen. It differs from `current` only while something is being moved. */
  let contour: Contour;
  let isMoving = false;
  const histories = new WeakMap<LibraryFoil, { past: Contour[]; future: Contour[] }>();

  let alpha = 4;
  let reynolds = 100_000;
  let critical = CALM_AIR;
  let picture: FoilPicture | null = null;
  let pointCount = 8;
  let chosen: { side: Side; index: number } | null = null;

  // Left: where airfoils come from.
  const digits = el('input', { type: 'text', inputMode: 'numeric', maxLength: 5, placeholder: '2412', ariaLabel: 'Four or five digits of NACA' });
  const meaning = el('p', { className: 'foil-note' });
  const problem = el('p', { className: 'message', role: 'alert', hidden: true });
  const lists = el('div');
  const newForm = el('form', { className: 'foil-new' }, el('span', {}, 'NACA'), digits, el('button', { type: 'submit' }, 'Create'));
  digits.oninput = () => {
    try {
      meaning.textContent = digits.value === '' ? '' : `${nacaShape(digits.value).meaning}.`;
    } catch (error) {
      meaning.textContent = digits.value.length < 4 ? '' : `${messageOf(error)}.`;
    }
  };
  newForm.onsubmit = (event) => {
    event.preventDefault();
    try {
      const { name, contour: made } = nacaAirfoil(digits.value || digits.placeholder);
      // The usual ones are in the list already.
      const known = [...mine(), ...ready()].find((source) => source.name === name && (!source.foil || isSameShape(source.contour, made)));
      pick(known ?? fromLibrary(library.add(name, made)));
      meaning.textContent = known && !known.foil ? 'It is in the list already.' : '';
    } catch (error) {
      meaning.textContent = `${messageOf(error)}.`;
    }
  };
  const openFile = button('Open .dat', () => {
    const input = el('input', { type: 'file', accept: '.dat,.txt,text/plain' });
    input.onchange = () => {
      const file = input.files?.[0];
      void file?.text().then((text) => {
        try {
          const read = parseDat(text, file.name.replace(/\.\w+$/, ''));
          pick(fromLibrary(library.add(read.name, read.contour)));
        } catch (error) {
          complain(`The file was not opened. ${messageOf(error)}`);
        }
      });
    };
    input.click();
  }, 'Points of an airfoil, for example from the UIUC database');

  // Middle: the drawing and the air.
  const air = el('div');
  const handles = el('div', { className: 'foil-handles' });
  const drawing = el('div', { className: 'foil-drawing' }, air, handles);
  const numbers = el('dl', { className: 'foil-numbers', ariaLive: 'polite' });
  const words = el('p', { className: 'foil-words' });
  const caution = el('p', { className: 'caution' });
  const angle = slider('Angle', [-8, 16], 0.5, '°', (value) => {
    alpha = value;
    angle.show(alpha);
    paint();
  });
  const speeds = select(
    REYNOLDS.map((value): [string, string] => [String(value), thousands(value)]),
    (value) => {
      reynolds = Number(value);
      library.first = reynolds;
      paint();
      showPolars();
    },
  );
  const airs = select(
    [['9', 'Calm'], ['7', 'Usual'], ['5', 'Rough']],
    (value) => {
      critical = Number(value);
      paint();
      view();
    },
  );
  const hint = el('p', { className: 'foil-note' });
  const progress = el('p', { className: 'foil-note', role: 'status' });
  let pressure: ChartBox | null = null;
  let polars: ChartBox[] = [];
  const charts = el('div', { className: 'page-charts' });
  const saveCsv = button('Save CSV', () => download(current, 'polars.csv', polarsCsv(rows()), 'text/csv'));

  // Right: the numbers and what to do with it.
  const name = el('input', { type: 'text', maxLength: LONGEST_NAME, ariaLabel: 'Name of the airfoil' });
  name.onchange = () => {
    if (current.foil) library.rename(current.foil, name.value);
    name.value = current.name;
  };
  const note = el('p', { className: 'foil-note' });
  const remove = button('Delete', () => {
    if (!current.foil) return;
    const gone = current.foil;
    const bringBack = library.remove(gone);
    pick(ofPart('wing'));
    problem.replaceChildren(`${gone.name} is gone. `, button('Bring it back', () => {
      bringBack();
      pick(fromLibrary(gone));
    }));
    problem.hidden = false;
  });
  const shape = SLIDERS.map(({ key, label, range, step }) => {
    const control = slider(label, range, step, ' %', (value) => move(() => reshape(current.contour, { ...proportionsOf(current.contour), [key]: value / 100 })), settle);
    return { key, ...control };
  });
  const facts = el('dl', { className: 'foil-facts' });
  const density = select([['5', 'Few'], ['8', 'Usual'], ['12', 'Many']], (value) => {
    pointCount = Number(value);
    chosen = null;
    showHandles();
  });
  density.value = String(pointCount);
  const height = el('input', { type: 'number', step: '0.05', ariaLabel: 'Height of the chosen point' });
  const heightLabel = el('span');
  height.onchange = () => {
    if (!chosen || !Number.isFinite(height.valueAsNumber)) return;
    const { side, index } = chosen;
    const by = height.valueAsNumber / 100 - heightOf(contour, side, pullPlaces(pointCount)[index]);
    move(() => pull(current.contour, side, index, pointCount, by));
    settle();
  };
  const heightRow = el('label', { className: 'row' }, heightLabel, height, el('span', { className: 'unit' }, '%'));
  const uses = el('div', { className: 'foil-uses' });
  const versus = el('select', { ariaLabel: 'Compare with' });
  versus.onchange = () => {
    compared = all()[Number(versus.value)] ?? null;
    draw();
    showPolars();
  };
  const summary = el('table', { className: 'foil-summary' });

  const undo = button('Undo', () => travel('past', 'future'), 'Ctrl or Cmd + Z');
  const redo = button('Redo', () => travel('future', 'past'), 'Ctrl or Cmd + Shift + Z');
  const back = button('Back to the editor', () => close());

  const element = el(
    'section',
    { className: 'page foils', hidden: true, ariaLabel: 'Airfoils' },
    el('div', { className: 'foil-head' }, el('h2', {}, 'Airfoils'), undo, redo, back),
    el('nav', { className: 'foil-list', ariaLabel: 'List of airfoils' }, el('h3', {}, 'New airfoil'), newForm, meaning, openFile, problem, lists),
    el(
      'div',
      { className: 'foil-middle' },
      drawing,
      el('p', { className: 'foil-note' }, 'Pull a point to change the shape. Hold Shift for small moves.'),
      el(
        'div',
        { className: 'foil-air trial' },
        angle.element,
        el('label', { title: 'Speed times chord. It says how strong friction is.' }, el('span', {}, 'Reynolds'), speeds),
        el('label', { title: 'Ncrit 9, 7 or 5. In rough air the layer turns turbulent sooner. Airplanes here always fly in calm air.' }, el('span', {}, 'Air'), airs),
      ),
      hint,
      numbers,
      words,
      caution,
      el(
        'p',
        { className: 'foil-key' },
        el('span', { className: 'laminar' }, 'Calm layer'),
        el('span', { className: 'turbulent' }, 'Turbulent'),
        el('span', { className: 'separated' }, 'Came off'),
        'Thickness to scale.',
      ),
      charts,
      el(
        'div',
        { className: 'graphs-bar' },
        el(
          'p',
          {},
          'Solved in your browser on the same principle as XFOIL. ',
          el('a', { href: COMPARISON, target: '_blank', rel: 'noopener' }, 'Compared with it'),
          ', not with a real wind tunnel.',
        ),
        saveCsv,
      ),
    ),
    el(
      'aside',
      { className: 'foil-panel' },
      name,
      note,
      el(
        'div',
        { className: 'foil-uses' },
        button('Duplicate', () => pick(fromLibrary(library.add(current.name, contour, current.foil && !isReady(current.foil) ? null : ownOf(current))))),
        button('Save .dat', () => download(current, 'airfoil.dat', datFile(current.name, contour), 'text/plain')),
        remove,
      ),
      el('h3', {}, 'On the airplane'),
      uses,
      progress,
      el('h3', {}, 'Shape'),
      el('div', { className: 'trial foil-shape' }, ...shape.map((control) => control.element)),
      facts,
      el('label', { className: 'row' }, el('span', {}, 'Points'), density),
      heightRow,
      el('h3', {}, 'Polar in numbers'),
      el('label', { className: 'row' }, el('span', {}, 'Compare with'), versus),
      summary,
    ),
  );

  const observer = new ResizeObserver(() => {
    if (element.hidden) return;
    draw();
    for (const box of [pressure, ...polars]) box?.draw();
  });
  observer.observe(charts);

  // What can be chosen.

  const fromLibrary = (foil: LibraryFoil): Source => ({ name: foil.name, contour: foil.contour, airfoil: foil.airfoil, foil });
  const fromAirfoil = (airfoil: Airfoil): Source => ({ name: airfoilName(airfoil), contour: contourOf(airfoil), airfoil, foil: null });
  const mine = () => library.foils.map(fromLibrary);
  const ready = () => airfoilIds.map(fromAirfoil);
  /** Airfoils that came with a design from a file or a link, or older versions of those in the library. */
  function foreign(): Source[] {
    const found: Airfoil[] = [];
    for (const part of PARTS) {
      const airfoil = store.design[part]?.airfoil;
      if (!airfoil || typeof airfoil === 'string') continue;
      const known = [...found, ...library.foils.flatMap((foil) => foil.airfoil ?? [])];
      if (!known.some((one) => isSameAirfoil(one, airfoil))) found.push(airfoil);
    }
    return found.map(fromAirfoil);
  }
  const all = () => [...mine(), ...foreign(), ...ready()];
  const isCurrent = (source: Source) =>
    current.foil ? current.foil === source.foil : !source.foil && !!source.airfoil && !!current.airfoil && isSameAirfoil(source.airfoil, current.airfoil);
  function ofPart(part: FoilPart): Source {
    const airfoil = store.design[part]?.airfoil ?? store.design.wing.airfoil;
    const foil = library.foils.find((one) => one.airfoil && isSameAirfoil(one.airfoil, airfoil));
    return foil ? fromLibrary(foil) : fromAirfoil(airfoil);
  }
  /** A copy of an airfoil that has polars does not need new ones. */
  const ownOf = ({ airfoil }: Source) => (airfoil && typeof airfoil === 'object' ? airfoil : null);

  function pick(source: Source): void {
    current = source;
    contour = source.contour;
    isMoving = false;
    chosen = null;
    problem.hidden = true;
    if (compared && isCurrent(compared)) compared = null;
    showAll();
    paint();
    view();
  }

  function complain(text: string): void {
    problem.textContent = text;
    problem.hidden = false;
  }

  // Changing the shape. Everything is a function of the shape before the move, so nothing adds up on the way.

  function move(change: () => Contour): void {
    contour = change();
    isMoving = true;
    showShape();
    paint();
  }

  /** The end of a move. An airfoil from the list stays as it is, and the user gets a copy. */
  function settle(): void {
    if (!isMoving) return;
    isMoving = false;
    if (isSameShape(contour, current.contour)) return;
    const before = current.contour;
    if (current.foil) library.reshape(current.foil, contour);
    else {
      compared ??= current;
      const wanted = library.foils.some((foil) => foil.name === current.name) || typeof current.airfoil === 'string' ? `My ${current.name}` : current.name;
      const made = library.add(wanted, contour);
      current = fromLibrary(made);
    }
    const history = historyOf(current.foil!);
    history.past.push(before);
    history.future = [];
    refresh();
  }

  function historyOf(foil: LibraryFoil) {
    const history = histories.get(foil) ?? { past: [], future: [] };
    histories.set(foil, history);
    return history;
  }

  function travel(from: 'past' | 'future', to: 'past' | 'future'): void {
    if (!current.foil) return;
    const history = historyOf(current.foil);
    const found = history[from].pop();
    if (!found) return;
    history[to].push(current.contour);
    library.reshape(current.foil, found);
    refresh();
    paint();
  }

  /** Something changed in the library or in the design. */
  function refresh(): void {
    if (element.hidden) return;
    if (current.foil) current = library.foils.includes(current.foil) ? fromLibrary(current.foil) : ofPart('wing');
    if (compared?.foil) compared = library.foils.includes(compared.foil) ? fromLibrary(compared.foil) : null;
    if (!isMoving) contour = current.contour;
    showAll();
    view();
  }
  library.subscribe(refresh);
  store.subscribe(refresh);

  // Showing it.

  function showAll(): void {
    showList();
    showShape();
    showPolars();
    if (document.activeElement !== name) name.value = current.name;
    name.disabled = remove.disabled = !current.foil;
    note.textContent = current.foil
      ? library.isKept ? 'Saved in this browser.' : 'This browser did not save it. Keep it as .dat.'
      : 'Change it and your copy appears in My airfoils.';
    const history = current.foil && historyOf(current.foil);
    undo.disabled = !history || history.past.length === 0;
    redo.disabled = !history || history.future.length === 0;
    const options = all();
    versus.replaceChildren(
      el('option', { value: '' }, 'Nothing'),
      ...options.flatMap((source, i) => (isCurrent(source) ? [] : [el('option', { value: String(i) }, source.name)])),
    );
    const place = options.findIndex((source) => compared && (compared.foil ? source.foil === compared.foil : !source.foil && isSameAirfoil(source.airfoil!, compared.airfoil!)));
    versus.value = place === -1 ? '' : String(place);
  }

  function showList(): void {
    const group = (title: string, sources: Source[], empty = '') =>
      sources.length === 0 && empty === ''
        ? []
        : [el('h3', {}, title), ...(sources.length === 0 ? [el('p', { className: 'foil-note' }, empty)] : []), ...sources.map(item)];
    const item = (source: Source) => {
      const used = PARTS.filter((part) => source.airfoil && store.design[part] && isSameAirfoil(store.design[part].airfoil, source.airfoil));
      const icon = el('span', { className: 'foil-icon' });
      icon.innerHTML = foilIcon(outlineOfContour(source.contour), 44, 14);
      const choice = button('', () => pick(source));
      choice.append(icon, el('span', { className: 'foil-name' }, source.name), el('span', { className: 'foil-used' }, used.join(', ')));
      choice.ariaCurrent = String(isCurrent(source));
      return choice;
    };
    const focused = lists.contains(document.activeElement);
    lists.replaceChildren(
      ...group('My airfoils', mine(), 'None yet. Create one, or change one from the list.'),
      ...group('Only in this airplane', foreign()),
      ...group('Ready made', ready()),
    );
    if (focused) lists.querySelector<HTMLElement>('[aria-current=true]')?.focus({ preventScroll: true });
  }

  function showShape(): void {
    const proportions = proportionsOf(contour);
    for (const { key, show } of shape) show(100 * proportions[key]);
    facts.replaceChildren(
      ...pairs([
        ['Nose radius', `${(100 * noseRadius(contour)).toFixed(2)} %`],
        ['Tail angle', `${radToDeg(tailAngle(contour)).toFixed(1)}°`],
      ]),
    );
    draw();
  }

  /** Asks for the flow. The outline changes at once, the air follows. */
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
      ...pairs([
        ['Lift, cl', cl.toFixed(3)],
        ['Drag, cd', cd.toFixed(4)],
        ['Lift / drag', (cl / cd).toFixed(0)],
        ['Moment, cm', cm.toFixed(3)],
      ]),
    );
    const report = describe(picture);
    words.textContent = report.sentences.join(' ');
    caution.textContent = report.caution;
    const spec = pressureChart(picture);
    if (pressure) pressure.change(spec);
    else {
      pressure = chart(spec, owner);
      charts.prepend(pressure.element);
      pressure.draw();
    }
  });
  const owner = {
    get name() {
      return current.name;
    },
  };

  function draw(): void {
    const width = Math.floor(drawing.clientWidth);
    if (width === 0) return;
    air.innerHTML = foilDrawing(outlineOfContour(contour), picture, degToRad(alpha), width, compared && outlineOfContour(compared.contour));
    showHandles();
  }

  // Points on the surface.

  /** All points, first those above. */
  const points = () => (['upper', 'lower'] as const).flatMap((side) => pullPlaces(pointCount).map((x, index) => ({ side, index, x, z: heightOf(contour, side, x) })));
  const nameOf = ({ side, x }: { side: Side; x: number }) => `${side === 'upper' ? 'Above' : 'Below'} at ${(100 * x).toFixed(0)} %`;

  function showHandles(): void {
    const width = Math.floor(drawing.clientWidth);
    if (width === 0) return;
    const { height: tall, at } = placement(degToRad(alpha), width);
    const found = points();
    // The elements stay during a move. A browser forgets a finger when the element under it is replaced.
    if (handles.dataset.for !== `${width} ${pointCount}`) {
      handles.dataset.for = `${width} ${pointCount}`;
      const knob = tag('circle', { r: 16, fill: 'transparent' }) + tag('circle', { r: 5, class: 'knob' });
      handles.innerHTML = tag('svg', { width, height: tall, viewBox: `0 0 ${width} ${tall}` }, ...found.map((point) => tag('g', { tabindex: 0, role: 'slider', 'aria-label': nameOf(point) }, knob)));
    }
    handles.querySelectorAll('g').forEach((element, i) => {
      const { x, z, side, index } = found[i];
      element.setAttribute('transform', `translate(${at(x, z).join(' ')})`);
      element.setAttribute('aria-valuetext', `${(100 * z).toFixed(2)} %`);
      element.classList.toggle('chosen', chosen?.side === side && chosen.index === index);
    });
    const point = chosen && found.find(({ side, index }) => side === chosen!.side && index === chosen!.index);
    heightLabel.textContent = point ? nameOf(point) : 'Chosen point';
    height.disabled = !point;
    if (document.activeElement !== height || isMoving) height.value = point ? (100 * point.z).toFixed(2) : '';
  }

  let grip: { last: number; by: number } | null = null;
  const placeOf = ({ clientX, clientY }: PointerEvent): Point => {
    const box = drawing.getBoundingClientRect();
    return [clientX - box.left, clientY - box.top];
  };
  const up = (event: PointerEvent) => placement(degToRad(alpha), Math.floor(drawing.clientWidth)).from(...placeOf(event))[1];
  handles.onpointerdown = (event) => {
    if (event.button !== 0) return;
    const [px, py] = placeOf(event);
    const { at } = placement(degToRad(alpha), Math.floor(drawing.clientWidth));
    const near = points()
      .map((point) => ({ ...point, far: Math.hypot(at(point.x, point.z)[0] - px, at(point.x, point.z)[1] - py) }))
      .sort((a, b) => a.far - b.far)[0];
    if (near.far > REACH) return;
    chosen = { side: near.side, index: near.index };
    grip = { last: up(event), by: 0 };
    handles.setPointerCapture(event.pointerId);
    showHandles();
  };
  handles.onpointermove = (event) => {
    if (!grip || !chosen) return;
    const now = up(event);
    grip.by += (now - grip.last) * (event.shiftKey ? FINE : 1);
    grip.last = now;
    const { side, index } = chosen;
    const { by } = grip;
    move(() => pull(current.contour, side, index, pointCount, by));
  };
  handles.onpointerup = handles.onpointercancel = () => {
    grip = null;
    settle();
  };
  handles.addEventListener('focusin', ({ target }) => {
    if (grip) return;
    const i = [...handles.querySelectorAll('g')].findIndex((one) => one === target);
    if (i === -1) return;
    chosen = { side: i < pointCount ? 'upper' : 'lower', index: i % pointCount };
    showHandles();
  });
  let pressed = 0;
  handles.onkeydown = (event) => {
    if (!chosen || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    pressed += (event.key === 'ArrowUp' ? 0.0005 : -0.0005) * (event.shiftKey ? FINE : 1);
    const { side, index } = chosen;
    move(() => pull(current.contour, side, index, pointCount, pressed));
  };
  handles.onkeyup = () => {
    pressed = 0;
    settle();
  };

  // Polars. In calm air they are those that the airplane flies with, other air is computed only to look at.

  let other: { contour: Contour; critical: number; rows: (PolarRow | null)[]; stop: () => void } | null = null;
  let patience = 0;
  let trouble = '';

  /** Starts to compute polars for rough air, when they are wanted and nothing more important runs. */
  function view(): void {
    const isWanted = critical !== CALM_AIR && !element.hidden;
    if (other && (!isWanted || other.critical !== critical || !isSameShape(other.contour, contour))) {
      other.stop();
      other = null;
    }
    clearTimeout(patience);
    if (isWanted && !other && !library.isBusy) {
      patience = window.setTimeout(() => {
        const job = { contour, critical, rows: REYNOLDS.map((): PolarRow | null => null), stop: () => {} };
        other = job;
        trouble = '';
        job.stop = computePolars(contour, critical, reynolds, (index, row) => {
          job.rows[index] = row;
          showPolars();
        }, (message) => {
          trouble = message;
          showPolars();
        });
      }, PATIENCE);
    }
    showPolars();
  }

  function rows(): (Row | null)[] {
    if (critical !== CALM_AIR) return other?.rows ?? REYNOLDS.map(() => null);
    if (current.foil && !isReady(current.foil)) return [...current.foil.rows];
    return tableOf(current.airfoil!);
  }

  function showPolars(): void {
    const all = rows();
    const done = all.filter((row) => row !== null).length;
    const failed = critical === CALM_AIR ? (current.foil?.problem ?? '') : trouble;
    const isDone = done === all.length;
    progress.textContent = failed ? `No polars. ${failed}.` : isDone ? borrowedText() : `Computing polars, ${done} of ${all.length}…`;
    saveCsv.disabled = !isDone;
    showUses();
    // The old curves stay pale until there are new ones.
    charts.classList.toggle('waits', done === 0);
    const rival = compared?.airfoil ?? null;
    const column = REYNOLDS.indexOf(reynolds);
    showSummary(all[column], rival && tableOf(rival)[column]);
    if (done === 0) return;
    const specs = polarCharts(all, reynolds, rival && { name: compared!.name, rows: tableOf(rival) });
    if (polars.length > 0) polars.forEach((box, i) => box.change(specs[i]));
    else {
      polars = specs.map((spec) => chart(spec, owner));
      charts.append(...polars.map((box) => box.element));
      polars.forEach((box) => box.draw());
    }
  }

  /** Where the airplane flies with a polar that does not belong there. */
  function borrowedText(): string {
    const own = critical === CALM_AIR ? ownOf(current) : null;
    const slow = own ? borrowedAt(own) : [];
    return slow.length === 0 ? '' : `No steady flow up to Reynolds ${thousands(slow[slow.length - 1])}. The airplane uses the next polar there, which is too good.`;
  }

  function showSummary(row: Row | null, rival: Row | null): void {
    const [ours, theirs] = [row, rival].map((one) => one && summaryOf(one));
    type Summary = NonNullable<ReturnType<typeof summaryOf>>;
    const lines: [string, (found: Summary) => string][] = [
      ['Most lift', ({ mostLift }) => `${mostLift.cl.toFixed(2)} at ${signed(mostLift.alpha, 0)}°`],
      ['Lift / drag', ({ bestGlide }) => `${bestGlide.ratio.toFixed(0)} at ${signed(bestGlide.alpha, 0)}°`],
      ['Least drag', ({ leastDrag }) => leastDrag.cd.toFixed(4)],
      ['No lift at', ({ zeroLift }) => (zeroLift ? `${signed(zeroLift.alpha, 1)}°` : '?')],
      ['Moment', ({ zeroLift }) => (zeroLift ? signed(zeroLift.cm, 3) : '?')],
    ];
    const cells = (read: (found: Summary) => string) => [ours, ...(rival ? [theirs] : [])].map((found) => el('td', {}, found ? read(found) : ''));
    summary.replaceChildren(
      el('thead', {}, el('tr', {}, el('th', {}, `Re ${thousands(reynolds)}`), el('th', {}, rival ? 'This' : ''), ...(rival ? [el('th', {}, compared!.name)] : []))),
      el('tbody', {}, ...lines.map(([label, read]) => el('tr', {}, el('th', {}, label), ...cells(read)))),
    );
  }

  function showUses(): void {
    const parts = PARTS.filter((part) => store.design[part] !== null);
    if (uses.childElementCount !== parts.length) uses.replaceChildren(...parts.map((part) => button('', () => use(part))));
    parts.forEach((part, i) => {
      const control = uses.children[i] as HTMLButtonElement;
      const isUsed = current.airfoil !== null && isSameAirfoil(store.design[part]!.airfoil, current.airfoil);
      control.textContent = isUsed ? `On the ${part} ✓` : `Use on the ${part}`;
      control.disabled = isUsed || (current.foil !== null && !isReady(current.foil));
      control.onclick = () => use(part);
    });
  }

  function use(part: FoilPart): void {
    const target = store.design[part];
    if (target && current.airfoil) store.commit({ ...store.design, [part]: { ...target, airfoil: current.airfoil } });
  }

  function close(): void {
    settle();
    element.hidden = true;
    painter.stop();
    other?.stop();
    other = null;
    clearTimeout(patience);
    onEdit();
  }
  document.addEventListener('keydown', (event) => {
    if (element.hidden) return;
    if (event.key === 'Escape') close();
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'z') return;
    if (event.target instanceof HTMLInputElement && event.target.type === 'text') return;
    event.preventDefault();
    if (event.shiftKey) travel('future', 'past');
    else travel('past', 'future');
  });

  return {
    element,
    open(part, level) {
      element.hidden = false;
      element.scrollTop = 0;
      back.focus();
      picture = null;
      hint.textContent = level ? `The wing flies at Reynolds ${thousands(level)} in level flight.` : '';
      if (level) {
        const distance = (value: number) => Math.abs(Math.log(value / level));
        reynolds = library.first = REYNOLDS.reduce((best, value) => (distance(value) < distance(best) ? value : best));
      }
      speeds.value = String(reynolds);
      airs.value = String(critical);
      angle.show(alpha);
      if (part === null && current) refresh();
      pick(part === null && current ? current : ofPart(part ?? 'wing'));
    },
  };
}

const COMPARISON = 'https://github.com/Svitek0/wingmesh/blob/main/docs/validation-airfoil.md';

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const signed = (value: number, decimals: number): string => (value + 0).toFixed(decimals).replace(/^-(?=0(\.0*)?$)/, '').replace('-', '−');
const thousands = (value: number): string => `${Math.round(value / 1000)} 000`;
const pairs = (list: readonly (readonly [string, string])[]) => list.map(([term, value]) => el('div', {}, el('dt', {}, term), el('dd', {}, value.replace('-', '−'))));

/** A slider with a number that can also be typed. `onEnd` comes when the user lets it go. */
function slider(label: string, [least, most]: readonly [number, number], step: number, unit: string, onInput: (value: number) => void, onEnd = () => {}) {
  const limits = { min: String(least), max: String(most), step: String(step) };
  const input = el('input', { type: 'range', ...limits, ariaLabel: label });
  const typed = el('input', { type: 'number', ...limits, ariaLabel: `${label}, number` });
  input.oninput = () => onInput(input.valueAsNumber);
  input.onchange = onEnd;
  typed.onchange = () => {
    if (!Number.isFinite(typed.valueAsNumber)) return;
    onInput(Math.min(most, Math.max(least, typed.valueAsNumber)));
    onEnd();
  };
  return {
    element: el('div', { className: 'foil-slider' }, el('span', {}, label), input, typed, el('span', { className: 'unit' }, unit.trim())),
    show(value: number) {
      input.value = String(value);
      typed.value = value.toFixed(step < 1 ? 1 : 0);
    },
  };
}

/** Height of one side between its points. */
function heightOf({ x, ...sides }: Contour, side: Side, at: number): number {
  const i = Math.max(1, x.findIndex((place) => place >= at));
  const [a, b] = [sides[side][i - 1], sides[side][i]];
  return a + ((b - a) * (at - x[i - 1])) / (x[i] - x[i - 1]);
}

/** Polars that the airplane uses, at the points where they are known. */
const tableOf = (airfoil: Airfoil): Row[] => REYNOLDS.map((reynolds) => ALPHAS_DEG.map((alpha) => polarAt(airfoil, degToRad(alpha), reynolds)));

const COLORS = ['tail', 'wing', 'xflr5'];

/** Curves for the chosen Reynolds number and for a slower and a faster flight. */
function polarCharts(rows: readonly (Row | null)[], reynolds: number, rival: { name: string; rows: Row[] } | null): ChartSpec[] {
  const chosen = REYNOLDS.indexOf(reynolds);
  const middle = Math.min(REYNOLDS.length - 3, Math.max(2, chosen));
  const near = [middle - 2, middle, middle + 2].map((index) => (index === middle ? chosen : index));
  const lines = (pointOf: (alpha: number, values: Values) => Point | null): Line[] => {
    const curve = (row: Row) =>
      ALPHAS_DEG.map((alpha, column) => {
        const values = alpha >= SHOWN[0] && alpha <= SHOWN[1] ? row[column] : null;
        return values && pointOf(alpha, values);
      });
    const computed = near.flatMap((index, i): Line[] => {
      const row = rows[index];
      return row ? [{ name: `${REYNOLDS[index] / 1000}k`, color: COLORS[i], points: curve(row) }] : [];
    });
    if (rival) computed.push({ name: rival.name, color: 'quiet', isDashed: true, points: curve(rival.rows[chosen]) });
    return computed.filter(({ points }) => points.some((point) => point !== null));
  };
  return [
    { title: 'Polar', x: 'cd', y: 'cl', fromZero: true, lines: lines((_, { cl, cd }) => (cd > MOST_DRAG ? null : [cd, cl])) },
    { title: 'Lift', x: 'angle [°]', y: 'cl', lines: lines((alpha, { cl }) => [alpha, cl]) },
    { title: 'Moment', x: 'angle [°]', y: 'cm', lines: lines((alpha, { cm }) => [alpha, cm]) },
  ];
}

function polarsCsv(rows: readonly (Row | null)[]): string {
  const lines = rows.flatMap((row, i) =>
    (row ?? []).flatMap((values, column) =>
      values ? [[REYNOLDS[i], ALPHAS_DEG[column], values.cl.toFixed(4), values.cd.toFixed(5), values.cm.toFixed(4)].join(',')] : [],
    ),
  );
  return ['reynolds,alpha_deg,cl,cd,cm', ...lines, ''].join('\n');
}
