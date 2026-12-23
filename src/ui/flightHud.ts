import type { Outcome, Sticks } from '../core/flight.ts';
import { button, el } from './dom.ts';
import type { FlightCommand, FlightSource } from './flightControls.ts';
import type { Point, Side, Thumb } from './thumbSticks.ts';

export interface FlightInfo {
  /** [m/s] and [m] */
  airspeed: number;
  stallSpeed: number;
  height: number;
  climb: number;
  /** [g] */
  loadFactor: number;
  sticks: Sticks;
  /** Largest stall of any wing strip on each half, 0..1. */
  stallLeft: number;
  stallRight: number;
  /** Shown next to its slider [m/s]. */
  windSpeed: number;
  outcome: Outcome;
  isPaused: boolean;
  /** On a touch screen the flight begins, and goes on after a pause, when a thumb is on a stick. */
  isWaiting: boolean;
  source: FlightSource;
  thumbs: Record<Side, Thumb | null>;
  camera: 'pilot' | 'chase';
}

export interface FlightHud {
  element: HTMLElement;
  /** Where thumbs can touch the screen to take a stick. */
  zones: Record<Side, HTMLElement>;
  /** Called in every frame. */
  show(info: FlightInfo): void;
}

/** Where the sliders begin. The flight has to begin with the same weather. */
export const FIRST_WEATHER = { speed: 2, gusts: 1 };
const MOST_WIND = 12;
const GUSTS = ['None', 'Usual', 'Strong'];

/** Without the sum a tiny negative number would show as "-0.0". */
const fixed = (value: number, digits: number) => (Number(value.toFixed(digits)) + 0).toFixed(digits);

/** Slower than this is as good as level [m/s]. */
const LEVEL = 0.5;

export const numbersOf = ({ airspeed, height, climb, loadFactor, sticks }: FlightInfo) => ({
  speed: fixed(airspeed, 1),
  height: fixed(height, 0),
  trend: Math.abs(climb) < LEVEL ? '' : climb > 0 ? '↑' : '↓',
  load: fixed(loadFactor, 1),
  throttle: fixed(100 * sticks.throttle, 0),
});

/** Little is left for a turn or a gust. After the flight a low speed is fine. */
export const isNearStall = ({ airspeed, stallSpeed, outcome }: FlightInfo): boolean =>
  outcome === 'flying' && airspeed < 1.1 * stallSpeed;

/** A stall ends lower than it began, otherwise the word would flicker. */
export const isStalled = (stall: number, wasStalled: boolean): boolean => stall > (wasStalled ? 0.3 : 0.5);

export function stallText(left: boolean, right: boolean): string {
  if (left && right) return 'Stalled';
  if (left) return 'Left wing stalled';
  return right ? 'Right wing stalled' : '';
}

/** Places of both sticks (mode 2) in their squares, from -1 to 1, right and down as on the screen. */
export function stickPlaces({ roll, pitch, yaw, throttle }: Sticks) {
  return { left: [yaw, 1 - 2 * throttle], right: [roll, pitch] } as const;
}

export const outcomeText = (outcome: Outcome): { title: string; sentence: string } =>
  ({
    flying: { title: '', sentence: '' },
    landed: { title: 'Landed', sentence: 'The airplane is down in one piece.' },
    crashed: { title: 'Crashed', sentence: 'It hit the ground too hard.' },
  })[outcome];

/** Passes on only a changed value. Most of the 60 frames in a second change nothing in the page. */
export function onChange<T>(write: (value: T) => void): (value: T) => void {
  let last: T | undefined;
  return (value) => {
    if (value === last) return;
    last = value;
    write(value);
  };
}

/**
 * Takes the focus from a control after a click, so the next Space or arrow goes to the airplane.
 * Somebody who comes with Tab keeps it.
 */
export function letGoAfterClick(element: HTMLElement): void {
  let isPointer = false;
  element.addEventListener('pointerdown', () => (isPointer = true));
  element.addEventListener('keyup', ({ code }) => {
    if (code === 'Tab') isPointer = false;
  });
  // A dragged slider ends with a change, everything else with a click.
  for (const type of ['click', 'change']) {
    element.addEventListener(type, () => {
      if (isPointer) letGo(element);
    });
  }
}

function letGo(element: HTMLElement): void {
  const focused = document.activeElement as HTMLElement | null;
  if (focused && element.contains(focused)) focused.blur();
}

type KeyList = readonly (readonly [keys: string, action: string])[];
const KEYS: Record<FlightInfo['source'], KeyList> = {
  keyboard: [
    ['← →', 'Roll'],
    ['↓ ↑', 'Nose up, down'],
    ['A D', 'Rudder'],
    ['W S', 'Throttle'],
    ['Space', 'Pause'],
    ['R', 'Restart'],
    ['C', 'Camera'],
    ['E', 'Edit airplane'],
  ],
  // The same for a transmitter in mode 2, only without the buttons.
  gamepad: [
    ['Right stick', 'Roll, nose'],
    ['Left stick', 'Rudder, throttle'],
    ['Triggers', 'Throttle'],
    ['Start', 'Pause'],
    ['X', 'Restart'],
    ['Y', 'Camera'],
    ['Back', 'Edit airplane'],
  ],
  touch: [], // the sticks have their own labels
};

const STORAGE_KEY = 'wingmesh.flightKeys';

/** The browser storage may be full or switched off, and then the list only does not remember. */
export function rememberKeys(isOpen: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, isOpen ? 'open' : 'closed');
  } catch (error) {
    console.warn('The list of keys was not saved in the browser', error);
  }
}

/** Null when nobody has opened or closed the list yet. */
export function recallKeys(): boolean | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === null ? null : saved === 'open';
  } catch (error) {
    console.warn('The saved list of keys could not be read', error);
    return null;
  }
}

/** Digits faster than this cannot be read [ms]. */
const NUMBERS_EVERY = 100;

/** Numbers, sticks and buttons over the scene. */
export function createFlightHud(events: {
  command(command: FlightCommand): void;
  weather(speed: number, gusts: number): void;
}): FlightHud {
  const speed = number('Speed', 'm/s');
  const height = number('Height', 'm');
  const load = number('Load', 'g');
  const throttle = number('Throttle', '%');
  const trend = el('dd', { className: 'trend' });
  height.element.append(trend);
  const showTrend = onChange<string>((text) => (trend.textContent = text));
  const warn = onChange<boolean>((isNear) => speed.element.classList.toggle('near-stall', isNear));

  const word = el('p', { className: 'hud-word', ariaLive: 'polite' });
  const showWord = onChange<string>((text) => (word.textContent = text));

  const left = stick('Throttle, rudder');
  const right = stick('Nose, roll');
  const zones = { left: el('div', { className: 'hud-zone' }), right: el('div', { className: 'hud-zone' }) };

  const pause = button('Pause', () => events.command('pause'), 'Space or P');
  const showPause = onChange<string>((label) => (pause.textContent = label));
  const camera = button('Camera', () => events.command('camera'));
  const showCamera = onChange<FlightInfo['camera']>((now) => {
    camera.title = `${now === 'pilot' ? 'Fly behind the airplane' : 'Stand on the ground'} (C)`;
  });
  const restart = (label: string) => button(label, () => events.command('restart'), 'R');
  const edit = () => button('Edit airplane', () => events.command('edit'), 'E or Esc');

  const wind = slider('Wind', MOST_WIND, FIRST_WEATHER.speed);
  const gusts = slider('Gusts', GUSTS.length - 1, FIRST_WEATHER.gusts);
  const showWind = (value: number) => wind.show(`${fixed(value, 0)} m/s`);
  const showGusts = () => gusts.show(GUSTS[gusts.input.valueAsNumber]);
  wind.input.oninput = gusts.input.oninput = () => {
    showWind(wind.input.valueAsNumber);
    showGusts();
    events.weather(wind.input.valueAsNumber, gusts.input.valueAsNumber);
  };
  showWind(FIRST_WEATHER.speed);
  showGusts();

  const keys = keyList();

  const title = el('h2');
  const sentence = el('p');
  const end = el(
    'section',
    { className: 'hud-end', hidden: true, ariaLabel: 'End of the flight' },
    title,
    sentence,
    el('div', { className: 'hud-buttons' }, restart('Fly again'), edit()),
  );
  const showOutcome = onChange<Outcome>((outcome) => {
    const text = outcomeText(outcome);
    title.textContent = text.title;
    sentence.textContent = text.sentence;
    pause.disabled = outcome !== 'flying';
    if (outcome === 'flying') letGo(end); // a hidden button would keep Space
    end.hidden = outcome === 'flying';
  });

  const element = el(
    'section',
    { className: 'hud', ariaLabel: 'Flight' },
    zones.left,
    zones.right,
    el(
      'div',
      { className: 'hud-top' },
      el('dl', { className: 'hud-numbers' }, speed.element, height.element, load.element, throttle.element),
      el('div', { className: 'hud-buttons' }, pause, restart('Restart'), camera, edit()),
    ),
    word,
    end,
    el(
      'div',
      { className: 'hud-bottom' },
      el('div', { className: 'hud-sticks', ariaHidden: 'true' }, left.element, right.element),
      el('div', { className: 'hud-settings trial' }, wind.element, gusts.element, keys.element),
    ),
  );
  letGoAfterClick(element);
  const mark = (name: string) => onChange<boolean>((isOn) => element.classList.toggle(name, isOn));
  const [markTouch, markWaiting, markResting] = ['is-touch', 'is-waiting', 'is-resting'].map(mark);

  let numbersAt = -Infinity;
  let isLeftStalled = false;
  let isRightStalled = false;
  return {
    element,
    zones,
    show(info) {
      const isFlying = info.outcome === 'flying';
      markTouch(info.source === 'touch');
      markWaiting(info.isWaiting);
      markResting(!isFlying || (info.isPaused && !info.isWaiting));
      const now = performance.now();
      if (now - numbersAt >= NUMBERS_EVERY || info.isPaused || !isFlying) {
        numbersAt = now;
        const numbers = numbersOf(info);
        speed.show(numbers.speed);
        height.show(numbers.height);
        showTrend(numbers.trend);
        load.show(numbers.load);
        throttle.show(numbers.throttle);
      }
      warn(isNearStall(info));
      isLeftStalled = isFlying && isStalled(info.stallLeft, isLeftStalled);
      isRightStalled = isFlying && isStalled(info.stallRight, isRightStalled);
      showWord(info.isWaiting ? 'Touch a stick to fly. Pull the right one down to climb.' : stallText(isLeftStalled, isRightStalled));

      const places = stickPlaces(info.sticks);
      left.show(info.thumbs.left?.place ?? places.left);
      right.show(info.thumbs.right?.place ?? places.right);
      left.moveTo(info.thumbs.left?.center ?? null);
      right.moveTo(info.thumbs.right?.center ?? null);
      showPause(info.isWaiting ? 'Fly' : info.isPaused ? 'Resume' : 'Pause');
      showCamera(info.camera);
      showWind(info.windSpeed);
      keys.show(info.source);
      showOutcome(info.outcome);
    },
  };
}

function number(label: string, unit: string) {
  const value = el('dd');
  return {
    element: el('div', {}, el('dt', {}, `${label} `, el('span', {}, unit)), value),
    show: onChange<string>((text) => (value.textContent = text)),
  };
}

function stick(label: string) {
  const knob = el('i');
  const element = el('div', {}, el('span', {}, label), knob);
  const move = onChange<string>((place) => (knob.style.translate = place));
  return {
    element,
    /** The styles say how far the knob goes. */
    show: ([x, y]: Point) => move(`calc(${fixed(x, 2)} * var(--travel)) calc(${fixed(y, 2)} * var(--travel))`),
    /** Under a thumb, or back to its corner with null. */
    moveTo: onChange<Point | null>((center) => {
      element.style.translate = '';
      if (!center) return;
      const { left, top, width, height } = element.getBoundingClientRect();
      element.style.translate = `${center[0] - left - width / 2}px ${center[1] - top - height / 2}px`;
    }),
  };
}

function slider(label: string, most: number, value: number) {
  const input = el('input', { type: 'range', min: '0', max: String(most), step: '1', ariaLabel: label });
  input.value = String(value);
  const output = el('output');
  return {
    element: el('label', {}, el('span', {}, label), input, output),
    input,
    show: onChange<string>((text) => (input.ariaValueText = output.textContent = text)),
  };
}

function keyList() {
  const list = el('dl');
  const element = el('details', { className: 'hud-keys' }, el('summary', {}, 'Controls'), list);
  // On a narrow window it would cover the airplane.
  let isOpen = recallKeys() ?? window.innerWidth > 900;
  element.open = isOpen;
  element.ontoggle = () => {
    // The browser reports also the first opening above, and that was not the pilot.
    if (element.open === isOpen) return;
    isOpen = element.open;
    rememberKeys(isOpen);
  };
  return {
    element,
    show: onChange<FlightInfo['source']>((source) => {
      list.replaceChildren(...KEYS[source].flatMap(([key, action]) => [el('dt', {}, key), el('dd', {}, action)]));
    }),
  };
}
