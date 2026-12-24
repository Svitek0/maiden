import {
  type Airfoil,
  airfoilIds,
  airfoilName,
  ALPHAS_DEG,
  type Contour,
  contourOf,
  datFile,
  type OwnAirfoil,
  polarAt,
  REYNOLDS,
} from '../core/airfoils.ts';
import { type Loss, troubleOf } from '../core/foil/hold.ts';
import { nacaAirfoil, nacaShape } from '../core/foil/naca.ts';
import { outlineOfContour } from '../core/foil/outline.ts';
import type { FoilPicture, LostPicture } from '../core/foil/picture.ts';
import { borrowedAt, isAlwaysStalled, NO_FLOW, type PolarRow } from '../core/foil/polar.ts';
import { pull, pullPlaces, type Side } from '../core/foil/pull.ts';
import { noseRadius, parseDat, type Proportions, proportionsOf, reshape, tailAngle } from '../core/foil/shape.ts';
import { summaryOf } from '../core/foil/summary.ts';
import { degToRad, radToDeg } from '../core/units.ts';
import { computePolars, FoilPainter } from '../workers/foilClient.ts';
import { ask } from './ask.ts';
import { chart, type ChartBox } from './chartBox.ts';
import type { DesignStore } from './designStore.ts';
import { button, el, select } from './dom.ts';
import { download } from './files.ts';
import { describe, describeLost, foilDrawing, foilIcon, isLost, type Placement, placement, placeText, pressureChart } from './foilDrawing.ts';
import { CALM_AIR, type FoilLibrary, isSameAirfoil, isSameShape, isSaved, type LibraryFoil, LONGEST_NAME } from './foilLibrary.ts';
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
/** The polar is about the flight, a stalled airfoil would squeeze it into a corner. A very bad one gets more. */
const MOST_DRAG = 0.08;
const TIMES_LEAST_DRAG = 2.5;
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
  /** What the user wants to see next to it. 'before' is the last saved shape, or the airfoil that this one was made from. */
  let versusWhat: Source | 'before' | null = 'before';
  /** Airfoils from which copies were made. */
  const origins = new WeakMap<LibraryFoil, Source>();
  /** The part whose airfoil was opened. */
  let openedFor: FoilPart | null = null;
  /** The shape on the screen. It differs from `current` only while something is being moved. */
  let contour: Contour;
  let isMoving = false;
  const histories = new WeakMap<LibraryFoil, { past: Contour[]; future: Contour[] }>();

  let alpha = 4;
  let reynolds = 100_000;
  let critical = CALM_AIR;
  let picture: FoilPicture | LostPicture | null = null;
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
      if (known) pick(known);
      else create(name, made);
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
          create(read.name, read.contour);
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
  const scale = el('span', { className: 'plain' }, 'Thickness to scale.');
  const angle = slider('Angle', [-8, 16], 0.5, '°', (value) => {
    alpha = value;
    angle.show(alpha);
    paint(true);
  }, () => paint());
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
  const note = el('p', { className: 'foil-state', role: 'status' });
  const status = el('p', { className: 'foil-status', role: 'status' });
  const save = button('Save', () => void saveCurrent(), 'Ctrl or Cmd + S. The airplane gets the changes too.');
  save.className = 'main';
  const discard = button('Discard changes', () => {
    if (current.foil?.airfoil) change(contourOf(current.foil.airfoil));
  }, 'Back to the last saved shape. Undo brings the changes back.');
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
    const control = slider(label, range, step, ' %', (value) => move(() => reshape(current.contour, { ...proportionsOf(current.contour), [key]: value / 100 })), () => settle());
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
  const flying = el('p', { className: 'foil-note' });
  const versus = el('select', { ariaLabel: 'Compare with' });
  versus.onchange = () => {
    versusWhat = versus.value === 'before' ? 'before' : versus.value === '' ? null : all()[Number(versus.value)];
    draw();
    showPolars();
  };
  const summary = el('table', { className: 'foil-summary' });

  const undo = button('Undo', () => travel('past', 'future'), 'Ctrl or Cmd + Z');
  const redo = button('Redo', () => travel('future', 'past'), 'Ctrl or Cmd + Shift + Z');
  const back = button('Back to the editor', () => void leave());

  const element = el(
    'section',
    { className: 'page foils', hidden: true, ariaLabel: 'Airfoils' },
    el('div', { className: 'foil-head' }, el('h2', {}, 'Airfoils'), status, undo, redo, save, back),
    el('nav', { className: 'foil-list', ariaLabel: 'List of airfoils' }, el('h3', {}, 'New airfoil'), newForm, meaning, openFile, problem, lists),
    el(
      'div',
      { className: 'foil-middle' },
      drawing,
      el('p', { className: 'foil-note' }, 'Pull a point to change the shape. ', el('span', { className: 'foil-keys' }, 'Hold Shift for small moves.')),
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
        scale,
      ),
      charts,
      progress,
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
        discard,
        button('Duplicate', () => pick(fromLibrary(library.add(current.name, contour, ownOf(current) ?? readyCopy())))),
        button('Download .dat', () => download(current, 'airfoil.dat', datFile(current.name, contour), 'text/plain'), 'Points for XFLR5 and other programs'),
        remove,
      ),
      el('h3', {}, 'On the airplane'),
      uses,
      flying,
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
    // A design can carry an older version of an airfoil from the list.
    const names = new Set(library.foils.map((foil) => foil.name));
    return found.map(fromAirfoil).map((source) => (names.has(source.name) ? { ...source, name: `${source.name} (older)` } : source));
  }
  const all = () => [...mine(), ...foreign(), ...ready()];
  const isSame = (a: Source, b: Source) =>
    a.foil || b.foil ? a.foil === b.foil : a.airfoil !== null && b.airfoil !== null && isSameAirfoil(a.airfoil, b.airfoil);
  const isCurrent = (source: Source) => isSame(source, current);
  function ofPart(part: FoilPart): Source {
    const airfoil = store.design[part]?.airfoil ?? store.design.wing.airfoil;
    return all().find((source) => source.airfoil && isSameAirfoil(source.airfoil, airfoil))!;
  }
  /** A copy of an airfoil that has polars does not need new ones. */
  const ownOf = ({ airfoil }: Source) => (airfoil && typeof airfoil === 'object' ? airfoil : null);
  /** The same for an airfoil from the table. Its polars are as good as computed ones. */
  function readyCopy(): OwnAirfoil | null {
    const { airfoil } = current;
    if (typeof airfoil !== 'string') return null;
    const table = tableOf(airfoil);
    const read = (key: 'cl' | 'cd' | 'cm') => table.map((row) => row.map((values) => values![key]));
    return { name: current.name, upper: [...current.contour.upper], lower: [...current.contour.lower], cl: read('cl'), cd: read('cd'), cm: read('cm') };
  }
  const isChanged = () => current.foil !== null && !isSaved(current.foil);

  /** The airfoil to compare with. The shape before the changes is there only as long as there are some. */
  function rivalOf(): Source | null {
    if (versusWhat !== 'before') return versusWhat;
    const { foil } = current;
    if (!foil || isSaved(foil)) return isMoving ? { ...current, name: 'Before' } : null;
    return foil.airfoil ? { ...fromAirfoil(foil.airfoil), name: 'Saved' } : (origins.get(foil) ?? null);
  }

  function pick(source: Source): void {
    current = source;
    contour = source.contour;
    isMoving = false;
    chosen = null;
    problem.hidden = true;
    picture = null; // the air of another airfoil would hang around this one
    library.open(current.foil);
    showAll();
    paint();
    view();
  }

  /** A new airfoil from somewhere else is saved right away, nobody has to press anything. */
  function create(name: string, made: Contour): void {
    pick(fromLibrary(library.add(name, made)));
    void saveCurrent();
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
    paint(true);
  }

  /** The end of a move. */
  function settle(): void {
    if (!isMoving) return;
    isMoving = false;
    change(contour);
  }

  /** Changes the drawing for good. An airfoil from the list stays as it is, and the user gets a copy. */
  function change(next: Contour): void {
    const before = current;
    contour = next;
    if (!isSameShape(next, before.contour)) {
      if (before.foil) library.reshape(before.foil, next);
      else {
        const copy = library.add(typeof before.airfoil === 'string' ? `My ${before.name}` : before.name, next);
        origins.set(copy, before);
        current = fromLibrary(copy);
        library.open(copy);
      }
      const history = historyOf(current.foil!);
      history.past.push(before.contour);
      history.future = [];
    }
    refresh();
    paint();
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
    // The other airfoil may have changed too, or it is not there any more.
    if (versusWhat && versusWhat !== 'before') versusWhat = all().find((source) => isSame(source, versusWhat as Source)) ?? 'before';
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
    showState();
    const history = current.foil && historyOf(current.foil);
    undo.disabled = !history || history.past.length === 0;
    redo.disabled = !history || history.future.length === 0;
    const options = all();
    versus.replaceChildren(
      el('option', { value: '' }, 'Nothing'),
      el('option', { value: 'before' }, current.foil?.airfoil ? 'Last saved' : 'Original'),
      ...options.flatMap((source, i) => (isCurrent(source) ? [] : [el('option', { value: String(i) }, source.name)])),
    );
    const chosen = versusWhat;
    versus.value = chosen === 'before' ? 'before' : chosen === null || isCurrent(chosen) ? '' : String(options.findIndex((source) => isSame(source, chosen)));
  }

  /** What is saved, what flies and what is wrong. One place for all of it. */
  function showState(): void {
    const { foil } = current;
    const parts = PARTS.filter((part) => store.design[part] && current.airfoil && isSameAirfoil(store.design[part].airfoil, current.airfoil));
    const count = foil ? foil.rows.filter((row) => row !== null).length : 0;
    const isReady = count === REYNOLDS.length;
    const isSaving = foil !== null && library.isSaving(foil);
    const polarsText = isReady ? '' : `, polars ${count} of ${REYNOLDS.length}…`;
    const isBroken = foil !== null && foil.problem !== '';
    save.disabled = !isChanged() || isSaving;
    save.textContent = isSaving ? 'Saving…' : foil && !isChanged() ? 'Saved ✓' : 'Save';
    discard.disabled = !isChanged() || !foil?.airfoil;
    status.textContent = !foil
      ? typeof current.airfoil === 'string' ? 'Ready made' : 'Only in this airplane'
      : !isChanged() ? (parts.length > 0 ? `Saved, on the ${parts.join(' and ')}` : 'Saved, not on the airplane')
      : isBroken ? 'Not saved, it cannot fly'
      : isSaving ? `Saving${polarsText}`
      : `Not saved${polarsText}`;
    status.classList.toggle('caution', isBroken);
    note.classList.toggle('caution', isBroken);
    note.textContent = !foil
      ? 'Change it and your own copy appears in the list.'
      : !library.isKept ? 'This browser does not keep airfoils. Download it as .dat.'
      : isBroken ? reasonOf(foil).join(' ')
      : isChanged() ? (foil.airfoil ? 'The changes are only in the drawing.' : 'A new drawing.')
      : weaknessOf();
    flying.textContent = isChanged() && parts.length > 0 ? `The ${parts.join(' and ')} ${parts.length > 1 ? 'fly' : 'flies'} with the last saved shape.` : '';
  }

  const troubles = new WeakMap<Contour, Loss | null>();
  /** Why the drawing cannot fly, in words. */
  function reasonOf(foil: LibraryFoil): string[] {
    if (!foil.problem.startsWith(NO_FLOW)) return [`${foil.problem}.`];
    if (!troubles.has(foil.contour)) troubles.set(foil.contour, troubleOf(foil.contour));
    const trouble = troubles.get(foil.contour);
    return [
      `${foil.problem}.`,
      trouble ? `The air probably comes off ${placeText(trouble)} or sooner and does not return. Make it smoother there.` : 'Try a smoother shape.',
    ];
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
      const isDraft = source.foil !== null && !isSaved(source.foil);
      const draft = source.foil && library.isSaving(source.foil) ? 'saving…' : 'not saved';
      choice.append(icon, el('span', { className: 'foil-name' }, source.name), el('span', { className: isDraft ? 'foil-used caution' : 'foil-used' }, isDraft ? draft : used.join(', ')));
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
  function paint(isOnTheWay = false): void {
    draw();
    painter.request({ contour, air: { reynolds, critical }, alpha: degToRad(alpha), isMoving: isOnTheWay });
    isLastMoving = isOnTheWay;
    element.classList.add('is-late');
  }
  let isLastMoving = false;
  const painter = new FoilPainter((next) => {
    if (element.hidden) return;
    // On the way only the quick search is done. When it finds nothing, the old picture stays pale until the end of the move.
    if ((isLastMoving || painter.isBusy) && (!next || isLost(next))) return;
    picture = next;
    element.classList.toggle('is-late', painter.isBusy);
    draw();
    if (!picture) {
      numbers.replaceChildren();
      [words.textContent, caution.textContent] = ['The flow could not be computed.', ''];
      return;
    }
    const { cl, cd, cm } = isLost(picture) ? { cl: NaN, cd: NaN, cm: NaN } : picture.result;
    const show = (value: number, decimals: number) => (Number.isNaN(value) ? '?' : value.toFixed(decimals));
    numbers.replaceChildren(
      ...pairs([
        ['Lift, cl', show(cl, 3)],
        ['Drag, cd', show(cd, 4)],
        ['Lift / drag', show(cl / cd, 0)],
        ['Moment, cm', show(cm, 3)],
      ]),
    );
    scale.hidden = isLost(picture);
    const report = isLost(picture) ? describeLost(picture) : describe(picture);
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
    const rival = rivalOf();
    air.innerHTML = foilDrawing(outlineOfContour(contour), picture, degToRad(alpha), width, rival && outlineOfContour(rival.contour));
    showHandles();
  }

  // Points on the surface.

  /** All points, first those above. */
  const points = () => (['upper', 'lower'] as const).flatMap((side) => pullPlaces(pointCount).map((x, index) => ({ side, index, x, z: heightOf(contour, side, x) })));
  const nameOf = ({ side, x }: { side: Side; x: number }) => `${side === 'upper' ? 'Above' : 'Below'} at ${(100 * x).toFixed(0)} %`;

  function showHandles(): void {
    const width = Math.floor(drawing.clientWidth);
    if (width === 0) return;
    const { height: tall, at } = placed();
    const found = points();
    // The elements stay during a move. A browser forgets a finger when the element under it is replaced.
    if (handles.dataset.for !== `${width} ${tall} ${pointCount}`) {
      handles.dataset.for = `${width} ${tall} ${pointCount}`;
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

  const placed = () => placement(degToRad(alpha), Math.floor(drawing.clientWidth), outlineOfContour(contour));
  /** During a move the drawing may shrink to keep everything visible. The pointer is still read as at the start of the move. */
  let grip: { last: number; by: number; start: Placement } | null = null;
  const placeOf = ({ clientX, clientY }: PointerEvent): Point => {
    const box = drawing.getBoundingClientRect();
    return [clientX - box.left, clientY - box.top];
  };
  handles.onpointerdown = (event) => {
    if (event.button !== 0) return;
    const [px, py] = placeOf(event);
    const start = placed();
    const { at } = start;
    const near = points()
      .map((point) => ({ ...point, far: Math.hypot(at(point.x, point.z)[0] - px, at(point.x, point.z)[1] - py) }))
      .sort((a, b) => a.far - b.far)[0];
    if (near.far > REACH) return;
    chosen = { side: near.side, index: near.index };
    grip = { last: start.from(px, py)[1], by: 0, start };
    handles.setPointerCapture(event.pointerId);
    showHandles();
  };
  handles.onpointermove = (event) => {
    if (!grip || !chosen) return;
    const now = grip.start.from(...placeOf(event))[1];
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
    if (isChanged()) return [...current.foil!.rows];
    return tableOf(current.airfoil!);
  }

  function showPolars(): void {
    const all = rows();
    const done = all.filter((row) => row !== null).length;
    const isRough = critical !== CALM_AIR;
    const isDone = done === all.length;
    progress.textContent = !isRough || isDone ? '' : trouble ? `No polars. ${trouble}.` : `Computing polars for this air, ${done} of ${all.length}…`;
    saveCsv.disabled = !isDone;
    showState();
    showUses();
    // The old curves stay pale until there are new ones.
    charts.classList.toggle('waits', done === 0);
    const other = rivalOf();
    const rival = other?.airfoil ? { name: other.name, rows: tableOf(other.airfoil) } : null;
    const column = REYNOLDS.indexOf(reynolds);
    showSummary(all[column], rival && { name: rival.name, row: rival.rows[column] });
    if (done === 0) return;
    const specs = polarCharts(all, reynolds, rival);
    if (polars.length > 0) polars.forEach((box, i) => box.change(specs[i]));
    else {
      polars = specs.map((spec) => chart(spec, owner));
      charts.append(...polars.map((box) => box.element));
      polars.forEach((box) => box.draw());
    }
  }

  /** What is wrong with the numbers of a saved airfoil. */
  function weaknessOf(): string {
    const own = ownOf(current);
    if (!own) return '';
    if (isAlwaysStalled(own)) return 'The air is off at every angle, so its numbers are only rough.';
    const { slower, faster } = borrowedAt(own);
    return [
      slower.length > 0 ? `No steady flow up to Reynolds ${thousands(slower[slower.length - 1])}. The airplane uses the next polar there, which is too good.` : '',
      faster.length > 0 ? `No steady flow from Reynolds ${thousands(faster[0])} up. The airplane uses the last polar there.` : '',
    ].join(' ').trim();
  }

  function showSummary(row: Row | null, rival: { name: string; row: Row } | null): void {
    const [ours, theirs] = [row, rival?.row ?? null].map((one) => one && summaryOf(one));
    type Summary = NonNullable<ReturnType<typeof summaryOf>>;
    const lines: [string, (found: Summary) => string][] = [
      ['Most lift', ({ mostLift }) => `${mostLift.cl.toFixed(2)} at ${signed(mostLift.alpha, 0)}°`],
      ['Lift / drag', ({ bestGlide }) => `${bestGlide.ratio.toFixed(0)} at ${signed(bestGlide.alpha, 0)}°`],
      ['Least drag', ({ leastDrag }) => leastDrag.cd.toFixed(4)],
      ['No lift at', ({ zeroLift }) => (zeroLift ? `${signed(zeroLift.alpha, 1)}°` : '?')],
      ['Moment', ({ zeroLift }) => (zeroLift ? signed(zeroLift.cm, 3) : '?')],
    ];
    const cells = (read: (found: Summary) => string) => [ours, ...(rival ? [theirs] : [])].map((found) => el('td', {}, found ? read(found) : row ? 'none' : ''));
    summary.replaceChildren(
      el('thead', {}, el('tr', {}, el('th', {}, `Re ${thousands(reynolds)}`), el('th', {}, rival ? 'This' : ''), ...(rival ? [el('th', {}, rival.name)] : []))),
      el('tbody', {}, ...lines.map(([label, read]) => el('tr', {}, el('th', {}, label), ...cells(read)))),
    );
  }

  function showUses(): void {
    const parts = PARTS.filter((part) => store.design[part] !== null);
    if (uses.childElementCount !== parts.length) uses.replaceChildren(...parts.map((part) => button('', () => void use(part))));
    parts.forEach((part, i) => {
      const control = uses.children[i] as HTMLButtonElement;
      const isUsed = !isChanged() && current.airfoil !== null && isSameAirfoil(store.design[part]!.airfoil, current.airfoil);
      control.textContent = isUsed ? `On the ${part} ✓` : `Use on the ${part}`;
      control.disabled = isUsed;
      control.title = isChanged() ? 'Saves the changes first' : '';
    });
  }

  /** Saves the drawing, or says why it cannot be done. The user can do something else in the meantime. */
  async function saveCurrent(): Promise<boolean> {
    settle();
    const { foil } = current;
    if (!foil || (await library.save(foil))) return true;
    if (element.hidden || !foil.problem) return false;
    if (current.foil === foil) await explain(foil);
    else {
      problem.replaceChildren(`${foil.name} was not saved, it cannot fly. `, button('Show it', () => pick(fromLibrary(foil))));
      problem.hidden = false;
    }
    return false;
  }

  async function explain(foil: LibraryFoil): Promise<void> {
    const parts = PARTS.filter((part) => foil.airfoil && store.design[part] && isSameAirfoil(store.design[part].airfoil, foil.airfoil));
    const answer = await ask(
      `${foil.name} cannot be used like this`,
      [
        reasonOf(foil).join(' '),
        'Without a steady flow there is no polar, and without a polar the airplane cannot fly with it.',
        `The drawing stays in the list.${parts.length > 0 ? ` The ${parts.join(' and ')} ${parts.length > 1 ? 'keep' : 'keeps'} the last saved shape.` : ''}`,
      ],
      [['stay', 'Keep editing'], ...(foil.airfoil ? [['back', 'Back to the saved shape'] as const] : [])],
    );
    if (answer === 'back' && foil.airfoil && current.foil === foil) change(contourOf(foil.airfoil));
  }

  async function use(part: FoilPart): Promise<void> {
    settle();
    const wanted = current;
    if (!(await saveCurrent())) return;
    const target = store.design[part];
    const airfoil = wanted.foil?.airfoil ?? wanted.airfoil;
    if (target && airfoil) store.commit({ ...store.design, [part]: { ...target, airfoil } });
  }

  /**
   * Before leaving asks what to do with the changes, because the airplane does not have them. A save that
   * already runs goes on without the screen, so the second press of the button leaves at once.
   */
  async function leave(): Promise<void> {
    settle();
    const visit = visits;
    const { foil } = current;
    if (foil && isChanged() && foil.problem) {
      const answer = await ask(
        `${foil.name} is not saved`,
        [reasonOf(foil).join(' '), 'The airplane will not get this shape. The drawing stays in the list.'],
        [['stay', 'Keep editing'], ['leave', 'Leave anyway']],
      );
      if (answer !== 'leave') return;
    } else if (foil && isChanged() && !library.isSaving(foil)) {
      const part = openedFor && store.design[openedFor] && !(foil.airfoil && isSameAirfoil(store.design[openedFor]!.airfoil, foil.airfoil)) ? openedFor : null;
      const answer = await ask(
        `Save ${foil.name}?`,
        ['The airplane gets only saved airfoils. The drawing stays in the list either way.'],
        [...(part ? [['use', `Save and use on the ${part}`] as const] : []), ['save', part ? 'Only save' : 'Save'], ['leave', 'Not now']],
      );
      if (answer === null) return;
      if (answer === 'save' && !(await saveCurrent())) return;
      if (answer === 'use') {
        await use(part!);
        if (isChanged()) return;
      }
    }
    if (visit === visits && !element.hidden) close();
  }
  let visits = 0;

  function close(): void {
    element.hidden = true;
    library.open(null);
    painter.stop();
    other?.stop();
    other = null;
    clearTimeout(patience);
    onEdit();
  }
  document.addEventListener('keydown', (event) => {
    if (element.hidden || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') void leave();
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key.toLowerCase() === 's') {
      event.preventDefault();
      void saveCurrent();
    }
    if (event.key.toLowerCase() !== 'z') return;
    if (event.target instanceof HTMLInputElement && event.target.type === 'text') return;
    event.preventDefault();
    if (event.shiftKey) travel('future', 'past');
    else travel('past', 'future');
  });

  return {
    element,
    open(part, level) {
      visits++;
      element.hidden = false;
      element.scrollTop = 0;
      back.focus();
      picture = null;
      openedFor = part;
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
  const least = Math.min(...near.flatMap((index) => (rows[index] ?? []).flatMap((values) => values?.cd ?? [])));
  const most = Number.isFinite(least) ? Math.max(MOST_DRAG, TIMES_LEAST_DRAG * least) : MOST_DRAG;
  return [
    { title: 'Polar', x: 'cd', y: 'cl', fromZero: true, lines: lines((_, { cl, cd }) => (cd > most ? null : [cd, cl])) },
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
