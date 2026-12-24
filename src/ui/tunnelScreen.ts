import { type Airfoil, airfoilIds, airfoilName, type Contour, contourOf } from '../core/airfoils.ts';
import { outlineOfContour } from '../core/foil/outline.ts';
import { degToRad } from '../core/units.ts';
import { onThemeChange, styleOf } from '../theme.ts';
import { hasTunnel, placed, type Reading, TUNNEL, TunnelView, type What } from '../view/tunnel/tunnelView.ts';
import { chart } from './chartBox.ts';
import { button, el, select } from './dom.ts';
import type { FoilLibrary } from './foilLibrary.ts';
import type { ChartSpec } from './lineChart.ts';
import { slider } from './slider.ts';

/** An airfoil to put into the tunnel. */
export interface Model {
  name: string;
  contour: Contour;
}

export interface TunnelScreen {
  element: HTMLElement;
  /** `reynolds` belongs to the wing in level flight. */
  open(model: Model, reynolds: number | null, onClose: () => void): void;
}

const SPEEDS = [1000, 2000, 5000, 10_000];
/** What the colors mean, from the low end to the high one. The style names are the colors. */
const KEYS: Record<What, { ends: readonly [string, string]; colors: readonly string[] }> = {
  swirls: { ends: ['Turns clockwise', 'the other way'], colors: ['balance', 'sheet', 'handle'] },
  speed: { ends: ['Still air', '1.8 times the wind'], colors: ['sheet', 'balance'] },
  pressure: { ends: ['Suction', 'pressure'], colors: ['balance', 'sheet', 'handle'] },
};
/** Chords of air on the chart, and how many of them the averages take. */
const [SHOWN, AVERAGED] = [20, 8];
/** The wind has to grow and blow away the start, in chords. After a turn the air needs a bit too. */
const [SETTLED, AFTER_TURN] = [6, 1.5];
/** The numbers and the chart change four times a second, more could not be read. */
const PATIENCE = 250;

/** An airfoil in a running wind tunnel. */
export function createTunnelScreen(library: FoilLibrary): TunnelScreen {
  let model: Model;
  let view: TunnelView | null = null;
  let onClose = () => {};
  let reynolds = 5000;
  let alpha = 8;
  let what: What = 'swirls';
  let readings: Reading[] = [];
  /** Averages take only what came later. */
  let calmSince = SETTLED;
  let shownAt = 0;

  let canvas = el('canvas', { ariaLabel: 'The air flowing around the airfoil' });
  const body = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  body.append(shape);
  body.ariaHidden = 'true';
  const problem = el('p', { className: 'message', role: 'alert', hidden: true });
  const window_ = el('div', { className: 'tunnel-window' }, canvas, body, problem);

  const models = el('select', { ariaLabel: 'Airfoil' });
  let offered: Model[] = [];
  models.onchange = () => {
    model = offered[Number(models.value)];
    restart();
  };
  const pause = button('Pause', () => {
    if (!view) return;
    view.isPaused = !view.isPaused;
    pause.textContent = view.isPaused ? 'Go on' : 'Pause';
  });
  const back = button('Back', () => close());

  const angle = slider('Angle', [-10, 20], 0.5, '°', (value) => {
    alpha = value;
    angle.show(alpha);
    if (view) view.wanted = degToRad(alpha);
  });
  const speeds = select(
    SPEEDS.map((value): [string, string] => [String(value), thousands(value)]),
    (value) => {
      reynolds = Number(value);
      restart();
    },
  );
  speeds.value = String(reynolds);
  const whats = select<What>(
    [['swirls', 'Swirls'], ['speed', 'Speed'], ['pressure', 'Pressure']],
    (value) => {
      what = value;
      if (view) view.what = what;
      showKey();
    },
  );
  const smoke = el('input', { type: 'checkbox', checked: true });
  smoke.onchange = () => {
    if (view) view.hasSmoke = smoke.checked;
  };
  const key = el('p', { className: 'tunnel-key' });
  const numbers = el('dl', { className: 'foil-numbers' });
  const caution = el('p', { className: 'caution' });
  const forces = chart(specOf([]), { name: 'Wind tunnel' });

  const element = el(
    'section',
    { className: 'page tunnel', hidden: true, ariaLabel: 'Wind tunnel' },
    el('div', { className: 'foil-head' }, el('h2', {}, 'Wind tunnel'), models, pause, button('Start again', () => restart()), back),
    el(
      'div',
      { className: 'tunnel-body' },
      window_,
      key,
      el(
        'div',
        { className: 'foil-air trial' },
        angle.element,
        el('label', { title: 'Speed times chord. It says how strong friction is.' }, el('span', {}, 'Reynolds'), speeds),
        el('label', {}, el('span', {}, 'Colors'), whats),
        el('label', {}, smoke, el('span', {}, 'Smoke')),
      ),
      numbers,
      caution,
      forces.element,
    ),
  );
  new ResizeObserver(() => element.hidden || forces.draw()).observe(element);

  function showKey(): void {
    const { ends, colors } = KEYS[what];
    const bar = el('i');
    bar.style.background = `linear-gradient(to right, ${colors.map((color) => `var(--${color})`).join(', ')})`;
    key.replaceChildren(ends[0], bar, ends[1]);
  }

  function paint(): void {
    view?.paint({ low: styleOf('balance'), middle: styleOf('sheet'), high: styleOf('handle'), smoke: styleOf('ink') });
  }
  onThemeChange(paint);

  function place(angleNow: number): void {
    // The body is drawn over the air, so its edge is sharp however coarse the grid is.
    const { length, height } = TUNNEL;
    body.setAttribute('viewBox', `0 0 ${length * 1000} ${height * 1000}`);
    const outline = placed(outlineOfContour(model.contour), angleNow, 1000);
    shape.setAttribute('points', outline.map(([x, y]) => `${x.toFixed(1)},${(height * 1000 - 1 - y).toFixed(1)}`).join(' '));
  }

  function restart(): void {
    readings = [];
    calmSince = SETTLED;
    place(degToRad(alpha));
    show();
    if (!view) return;
    problem.hidden = true;
    view.isPaused = false;
    pause.textContent = 'Pause';
    try {
      view.start(outlineOfContour(model.contour), degToRad(alpha), reynolds);
    } catch (error) {
      complain(error instanceof Error ? error.message : String(error));
    }
  }

  function complain(text: string): void {
    problem.textContent = text;
    problem.hidden = false;
  }

  async function begin(): Promise<void> {
    // A canvas keeps its first card, so a new one is needed when that was lost.
    const fresh = el('canvas', { ariaLabel: canvas.ariaLabel });
    canvas.replaceWith(fresh);
    canvas = fresh;
    const made = await TunnelView.create(canvas).catch(() => null);
    if (element.hidden) return made?.stop();
    if (!made) return complain(NO_CARD);
    view = made;
    view.what = what;
    view.hasSmoke = smoke.checked;
    view.onProblem = complain;
    view.onTurn = (now) => {
      place(now);
      const { time } = readings[readings.length - 1] ?? { time: 0 };
      calmSince = Math.max(SETTLED, time + AFTER_TURN);
    };
    view.onReading = (reading) => {
      // A new start may still get an answer from the old one.
      if (readings.length > 0 && reading.time < readings[readings.length - 1].time) readings = [];
      readings.push(reading);
      const now = performance.now();
      if (now - shownAt < PATIENCE) return;
      shownAt = now;
      show();
    };
    paint();
    restart();
  }

  function show(): void {
    const { time } = readings[readings.length - 1] ?? { time: 0 };
    readings = readings.filter((reading) => reading.time > time - SHOWN);
    const taken = readings.filter((reading) => reading.time > Math.max(calmSince, time - AVERAGED));
    const isReady = taken.length > 0 && time - calmSince > 1;
    numbers.replaceChildren(
      ...(['cl', 'cd'] as const).flatMap((name) => {
        const values = taken.map((reading) => reading[name]);
        const [least, most] = [Math.min(...values), Math.max(...values)];
        const swings = isReady && most - least > 0.02;
        return [
          pair(name === 'cl' ? 'Lift, cl' : 'Drag, cd', isReady ? minus(values.reduce((a, b) => a + b, 0) / values.length, name === 'cl' ? 2 : 3) : '…'),
          pair('swings', swings ? `${minus(least, 2)} to ${minus(most, 2)}` : isReady ? 'no' : '…'),
        ];
      }),
    );
    // Before the wind is up the forces belong to the start, not to the airfoil.
    const drawn = readings.filter((reading) => reading.time > 1.5);
    const every = Math.ceil(drawn.length / 300);
    forces.change(specOf(drawn.filter((_, i) => i % every === 0)));
  }

  function offer(): void {
    const known = (airfoil: Airfoil): Model => ({ name: airfoilName(airfoil), contour: contourOf(airfoil) });
    offered = [...library.foils.map(({ name, contour }) => ({ name, contour })), ...airfoilIds.map(known)];
    if (!offered.some(({ name }) => name === model.name)) offered.unshift(model);
    models.replaceChildren(...offered.map(({ name }, i) => el('option', { value: String(i) }, name)));
    models.value = String(offered.findIndex(({ name }) => name === model.name));
  }

  function close(): void {
    view?.stop();
    view = null;
    element.hidden = true;
    onClose();
  }
  document.addEventListener('keydown', ({ key: pressed }) => {
    if (!element.hidden && pressed === 'Escape') close();
  });

  return {
    element,
    open(next, level, whenClosed) {
      model = next;
      onClose = whenClosed;
      element.hidden = false;
      element.scrollTop = 0;
      problem.hidden = true;
      back.focus();
      offer();
      angle.show(alpha);
      showKey();
      caution.textContent = `The wind is slow and the flow is flat. ${level ? `The wing flies at Reynolds ${thousands(level)}, take` : 'Take'} the numbers for the airplane from Airfoils.`;
      place(degToRad(alpha));
      if (hasTunnel()) void begin();
      else complain(NO_CARD);
      forces.draw();
    },
  };
}

const NO_CARD = 'This browser cannot compute on the graphics card (WebGPU). Try Chrome or Edge, or Safari 26 and newer.';

const specOf = (readings: readonly Reading[]): ChartSpec => ({
  title: 'Forces',
  x: 'chords of air',
  y: '',
  lines: (['cl', 'cd'] as const).map((name) => ({
    name: name === 'cl' ? 'Lift, cl' : 'Drag, cd',
    color: name === 'cl' ? 'wing' : 'xflr5',
    points: readings.length > 1 ? readings.map((reading) => [reading.time, reading[name]] as const) : [[0, 0], [1, 1]].map(() => null),
  })),
});

const thousands = (value: number): string => `${Math.round(value / 1000)} 000`;
const minus = (value: number, digits: number): string => (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits).replace('-', '−');
const pair = (term: string, value: string) => el('div', {}, el('dt', {}, term), el('dd', {}, value));
