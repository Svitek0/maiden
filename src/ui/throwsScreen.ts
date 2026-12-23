import { cautions } from '../core/advice.ts';
import type { Design } from '../core/design.ts';
import { analyze, type Performance } from '../core/performance.ts';
import type { PilotName } from '../core/pilot.ts';
import { trainer } from '../core/templates.ts';
import { onlyFrom, type Source, SOURCES, type ThrowResult, USUAL_SPREAD } from '../core/throws.ts';
import { type Change, CHANGES } from '../core/whatIf.ts';
import { ThrowsClient } from '../workers/throwsClient.ts';
import type { Series } from '../workers/throwsQueue.ts';
import { ThrowsView } from '../view/throwsView.ts';
import { button, el, select } from './dom.ts';
import {
  CHANGE_TEXTS,
  difference,
  differenceSentence,
  falling,
  flying,
  noCauseSentence,
  percent,
  PILOT_TEXTS,
  PILOTS_EXPLAINED,
  pilotSentence,
  ranked,
  SOURCE_TEXTS,
  type Tally,
} from './throwsSummary.ts';
import { UNITS } from './fields.ts';

/** Throws of every series, and how many more a click adds. */
const THROWS = 200;
/** Results come many times a second, the eye does not need all of them [ms]. */
const REFRESH = 150;

/** Which cloud is in the scene. */
type Shown = 'design' | 'reference' | 'change' | Source;
/** The advanced pilot has no bar of its own, it only shows how much worse the beginner is. */
type Which = Shown | 'advanced';

const PATHS = { both: 'Both', up: 'Still flying', down: 'Hit the ground' };
type Paths = keyof typeof PATHS;

export interface ThrowsScreen {
  element: HTMLElement;
  /** Fails when the design cannot fly at all. */
  open(design: Design): void;
}

/** Many first flights with small errors, next to those of the trainer. */
export function createThrowsScreen(onEdit: () => void): ThrowsScreen {
  const scene = el('div', { className: 'throws-scene' });
  let view: ThrowsView | null = null;
  let design = trainer;
  let pilot: PilotName = 'none';
  let spread = USUAL_SPREAD;
  let change: Change = 'tailWeight';
  let amount = CHANGE_TEXTS.tailWeight.usual;
  let count = THROWS;
  let shown: Shown = 'design';
  let paths: Paths = 'both';
  let before: Performance | null = null;
  let changed: { design: Design; performance: Performance } | null = null;
  let timer = 0;

  const client = new ThrowsClient(() => {
    if (timer === 0) timer = window.setTimeout(show, REFRESH);
  });

  const isReference = () => JSON.stringify({ ...design, name: '' }) === JSON.stringify({ ...trainer, name: '' });
  const seriesOf = (what: Which): Series => {
    if (what === 'design') return { design, spread, pilot };
    if (what === 'advanced') return { design, spread, pilot: 'advanced' };
    if (what === 'reference') return { design: trainer, spread, pilot };
    if (what === 'change') return { design: changed?.design ?? design, spread, pilot };
    return { design, spread: onlyFrom(what, spread), pilot };
  };

  /** The most urgent first. */
  function wanted(): Which[] {
    const list: Which[] = ['design'];
    if (!isReference()) list.push('reference');
    if (changed) list.push('change');
    if (pilot === 'beginner') list.push('advanced');
    return [...list, ...SOURCES];
  }

  function request(): void {
    client.want(wanted().map(seriesOf), count);
    show();
  }

  // The rows with a bar. A click shows the cloud of that row.
  const rows = new Map<Shown, Row>();
  function addRow(what: Shown, name: string): Row {
    const row = createRow(name, () => {
      shown = what;
      show();
    });
    rows.set(what, row);
    return row;
  }

  const pilotNote = el('p', { className: 'note' });
  const pilots = (Object.keys(PILOT_TEXTS) as PilotName[]).map((name) => {
    const choice = button(PILOT_TEXTS[name].label, () => {
      pilot = name;
      request();
    });
    return { name, choice };
  });

  const own = addRow('design', '');
  const reference = addRow('reference', 'Trainer, the reference');
  const against = el('p', { className: 'verdict' });
  const pilotDoubt = el('p', { className: 'caution' });
  const doubts = el('p', { className: 'caution' });

  const causes = SOURCES.map((source) => {
    const { label, unit, range } = SOURCE_TEXTS[source];
    const row = addRow(source, label);
    const input = numberInput(`${label}, standard deviation`, unit, range, (value) => {
      spread = { ...spread, [source]: unit.toSi(value) };
      request();
    });
    input.set(Number(unit.fromSi(spread[source]).toFixed(unit.digits)));
    const line = el('div', { className: 'cause' }, row.element, el('label', {}, '±', input.element, unit.label));
    return { source, row, line };
  });
  const causeList = el('div', { className: 'causes' }, ...causes.map(({ line }) => line));
  const noCause = el('p', { className: 'verdict' });

  const what = addRow('change', 'With the change');
  const effect = el('p', { className: 'note' });
  const improvement = el('p', { className: 'verdict' });
  const changeUnit = el('span');
  const changeInput = numberInput('Size of the change', UNITS.g, [0, 1], (value) => {
    amount = value;
    applyChange();
    request();
  });
  const changeList = select(
    (Object.keys(CHANGES) as Change[]).map((name): [Change, string] => [name, CHANGE_TEXTS[name].label]),
    (name) => {
      change = name;
      amount = CHANGE_TEXTS[name].usual;
      applyChange();
      request();
    },
  );
  changeList.ariaLabel = 'Change of the design';

  function applyChange(): void {
    const { unit, range } = CHANGE_TEXTS[change];
    changeInput.limit(range, unit.step);
    changeInput.set(amount);
    changeUnit.textContent = unit.label;
    changed = null;
    try {
      const next = CHANGES[change](design, unit.toSi(amount));
      changed = { design: next, performance: analyze(next) };
      effect.textContent = before ? effectSentence(before, changed.performance) : '';
    } catch (error) {
      effect.textContent = `It cannot fly like that. ${error instanceof Error ? error.message : ''}`;
      if (shown === 'change') shown = 'design';
    }
  }

  const outcomes = (Object.keys(PATHS) as Paths[]).map((name) => {
    const choice = button(PATHS[name], () => {
      paths = name;
      show();
    });
    choice.classList.add(name);
    return { name, choice };
  });

  const progress = el('p', { className: 'note', role: 'status' });
  const more = button(`${THROWS} more for every bar`, () => {
    count += THROWS;
    request();
  });

  const element = el(
    'div',
    { className: 'throws', hidden: true },
    scene,
    el(
      'section',
      { className: 'throws-panel', ariaLabel: 'First flight' },
      el('div', { className: 'throws-head' }, el('h2', {}, 'First flight'), button('Edit', leave, 'Esc')),
      el('div', { className: 'pilots', role: 'group', ariaLabel: 'Pilot' }, ...pilots.map(({ choice }) => choice)),
      pilotNote,
      el('details', {}, el('summary', {}, 'How the pilots work'), el('p', { className: 'note' }, PILOTS_EXPLAINED)),
      el('h3', {}, 'Still flying after 10 s'),
      own.element,
      reference.element,
      against,
      pilotDoubt,
      doubts,
      el('h3', {}, 'What to watch when building'),
      el('p', { className: 'note' }, 'Throws that one error alone brings down. Its usual size can be changed.'),
      causeList,
      noCause,
      el('h3', {}, 'What if'),
      el('div', { className: 'change' }, changeList, changeInput.element, changeUnit),
      effect,
      what.element,
      improvement,
      progress,
      more,
      el(
        'p',
        { className: 'note' },
        'An estimate for comparing designs, not the chance that yours will fly. Check the CG and the controls before every first throw.',
      ),
    ),
    el(
      'div',
      { className: 'throws-key', role: 'group', ariaLabel: 'Paths in the picture' },
      ...outcomes.map(({ choice }) => choice),
    ),
  );
  element.onkeydown = (event) => {
    if (event.key === 'Escape') leave();
  };

  function leave(): void {
    client.want([], 0);
    element.hidden = true;
    onEdit();
  }

  function show(): void {
    clearTimeout(timer);
    timer = 0;
    if (element.hidden) return;
    const resultsOf = (which: Which) => client.results(seriesOf(which)).results;

    for (const { name, choice } of pilots) choice.ariaPressed = String(name === pilot);
    const slower =
      pilot === 'beginner'
        ? differenceSentence(difference(resultsOf('design'), resultsOf('advanced')), 'the advanced pilot')
        : '';
    pilotNote.textContent = `${PILOT_TEXTS[pilot].note} ${slower}`;

    own.name(design.name);
    const mine = flying(resultsOf('design'));
    own.show(mine);
    pilotDoubt.textContent = pilotSentence(mine, pilot);
    reference.element.hidden = isReference();
    if (isReference()) {
      against.textContent = 'This is the reference itself. Other designs are compared with it.';
    } else {
      reference.show(flying(resultsOf('reference')));
      against.textContent = differenceSentence(difference(resultsOf('design'), resultsOf('reference')), 'the trainer');
    }

    const found = causes.map((cause) => ({ ...cause, tally: falling(resultsOf(cause.source)) }));
    for (const { row, tally } of found) row.show(tally);
    // Lines that jump away would take the focus with them.
    if (!causeList.contains(document.activeElement)) {
      const order = ranked(found).map(({ line }) => line);
      if (order.some((line, i) => line !== causeList.children[i])) causeList.append(...order);
    }
    const nothing = noCauseSentence(found.map(({ tally }) => tally), pilot);
    noCause.textContent = nothing ?? '';

    what.element.hidden = !changed;
    improvement.textContent = '';
    if (changed) {
      what.show(flying(resultsOf('change')));
      improvement.textContent = differenceSentence(difference(resultsOf('change'), resultsOf('design')), 'the design without it');
    }

    const all = wanted().map((which) => Math.min(count, flying(resultsOf(which)).count));
    const done = all.reduce((sum, landed) => sum + landed, 0);
    const isDone = done === count * all.length;
    progress.textContent = isDone
      ? `${count} throws for every bar. The thin lines are 95 % intervals.`
      : `Throwing, ${Math.floor(done / all.length)} of ${count} for every bar.`;
    more.disabled = !isDone;

    for (const [which, row] of rows) row.element.ariaPressed = String(which === shown);
    const cloud = resultsOf(shown).filter((result): result is ThrowResult => result !== undefined);
    const up = cloud.filter(({ isUp }) => isUp);
    const down = cloud.filter(({ isUp }) => !isUp);
    for (const { name, choice } of outcomes) {
      choice.ariaPressed = String(name === paths);
      if (name !== 'both') choice.textContent = `${PATHS[name]} ${(name === 'up' ? up : down).length}`;
    }
    view?.show(paths === 'down' ? [] : up, paths === 'up' ? [] : down);
  }

  return {
    element,
    open(next) {
      before = analyze(next);
      design = next;
      count = THROWS;
      shown = 'design';
      element.hidden = false;
      try {
        view ??= new ThrowsView(scene);
      } catch (error) {
        element.hidden = true;
        throw error;
      }
      doubts.textContent = Object.values(cautions(design, before)).join(' ');
      applyChange();
      request();
      pilots[0].choice.focus();
    },
  };
}

interface Row {
  element: HTMLButtonElement;
  name(text: string): void;
  show(tally: Tally): void;
}

/** Name, bar with its interval, and the share in numbers. */
function createRow(name: string, onclick: () => void): Row {
  const title = el('span', { className: 'bar-name' }, name);
  const bar = el('i', { className: 'bar' }, el('i'), el('b'));
  const value = el('output');
  const element = el('button', { type: 'button', className: 'bar-row', onclick }, title, value, bar);
  return {
    element,
    name: (text) => (title.textContent = text),
    show({ value: middle, low, high, count }) {
      value.textContent = count === 0 ? '' : percent(middle);
      element.title = count === 0 ? '' : `${percent(low)} to ${percent(high)}, ${count} throws`;
      bar.style.setProperty('--value', `${100 * middle}%`);
      bar.style.setProperty('--low', count === 0 ? '0%' : `${100 * low}%`);
      bar.style.setProperty('--high', count === 0 ? '0%' : `${100 * high}%`);
    },
  };
}

interface NumberInput {
  element: HTMLInputElement;
  set(value: number): void;
  limit(range: readonly [min: number, max: number], step: number): void;
}

/** Takes a finished number inside the range, otherwise goes back to the last good one. */
function numberInput(
  label: string,
  { step }: { step: number },
  range: readonly [min: number, max: number],
  onChange: (value: number) => void,
): NumberInput {
  const element = el('input', { type: 'number', ariaLabel: label });
  let last = 0;
  const set = (value: number) => {
    last = value;
    element.value = String(value);
  };
  const limit: NumberInput['limit'] = ([min, max], step) => {
    [element.min, element.max, element.step] = [min, max, step].map(String);
  };
  limit(range, step);
  element.onchange = () => {
    const value = element.valueAsNumber; // NaN when empty, which fails both comparisons
    if (value >= Number(element.min) && value <= Number(element.max)) {
      last = value;
      onChange(value);
    } else set(last);
  };
  return { element, set, limit };
}

function effectSentence(before: Performance, after: Performance): string {
  const back = UNITS.mm.fromSi(after.centerOfGravity[0] - before.centerOfGravity[0]);
  const [was, is] = [before, after].map(({ staticMargin }) => Math.round(100 * staticMargin));
  const shift = Math.round(Math.abs(back));
  const balance = shift === 0 ? 'The CG stays.' : `The CG moves ${shift} mm ${back > 0 ? 'back' : 'forward'}.`;
  return `${balance} Static margin ${was === is ? `stays ${is} %` : `${was} % to ${is} %`}.`;
}
