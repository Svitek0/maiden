import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  createFlightHud,
  FIRST_WEATHER,
  type FlightInfo,
  isNearStall,
  isStalled,
  letGoAfterClick,
  numbersOf,
  onChange,
  outcomeText,
  recallKeys,
  rememberKeys,
  stallText,
  stickPlaces,
} from './flightHud.ts';

const calm: FlightInfo = {
  airspeed: 9.04,
  stallSpeed: 6,
  height: 12.4,
  climb: 0,
  loadFactor: 1,
  sticks: { roll: 0, pitch: 0, yaw: 0, throttle: 0.45 },
  stallLeft: 0,
  stallRight: 0,
  windSpeed: 2,
  outcome: 'flying',
  isPaused: false,
  isWaiting: false,
  source: 'keyboard',
  thumbs: { left: null, right: null },
  camera: 'pilot',
};

describe('numbers', () => {
  test('always with the same number of digits behind the point', () => {
    expect(numbersOf(calm)).toEqual({ speed: '9.0', height: '12', trend: '', load: '1.0', throttle: '45' });
    expect(numbersOf({ ...calm, height: -0.02, loadFactor: -0.01 })).toMatchObject({ height: '0', load: '0.0' });
  });

  test('an arrow says that it climbs or sinks', () => {
    expect(numbersOf({ ...calm, climb: 1 }).trend).toBe('↑');
    expect(numbersOf({ ...calm, climb: -1 }).trend).toBe('↓');
    expect(numbersOf({ ...calm, climb: -0.4 }).trend).toBe('');
  });

  test('the speed warns below 1.1 of the stall speed, but not on the ground after the flight', () => {
    expect(isNearStall({ ...calm, airspeed: 6.7 })).toBe(false);
    expect(isNearStall({ ...calm, airspeed: 6.5 })).toBe(true);
    expect(isNearStall({ ...calm, airspeed: 0, outcome: 'landed' })).toBe(false);
  });
});

describe('words', () => {
  test('which wing is stalled', () => {
    expect(stallText(false, false)).toBe('');
    expect(stallText(true, false)).toBe('Left wing stalled');
    expect(stallText(false, true)).toBe('Right wing stalled');
    expect(stallText(true, true)).toBe('Stalled');
  });

  test('the word does not flicker around the limit', () => {
    expect(isStalled(0.4, false)).toBe(false);
    expect(isStalled(0.6, false)).toBe(true);
    expect(isStalled(0.4, true)).toBe(true);
    expect(isStalled(0.2, true)).toBe(false);
  });

  test('end of the flight', () => {
    expect(outcomeText('landed').title).toBe('Landed');
    expect(outcomeText('crashed').title).toBe('Crashed');
  });
});

test('the picture shows the hands of a pilot in mode 2, down is towards the pilot', () => {
  expect(stickPlaces({ roll: 1, pitch: 1, yaw: -1, throttle: 1 })).toEqual({ left: [-1, -1], right: [1, 1] });
  expect(stickPlaces({ roll: 0, pitch: -1, yaw: 0, throttle: 0 })).toEqual({ left: [0, 1], right: [0, -1] });
});

test('only a change is written', () => {
  const write = vi.fn();
  const show = onChange(write);
  for (const value of [false, false, true, true, false]) show(value);
  expect(write.mock.calls).toEqual([[false], [true], [false]]);
});

/** Just enough of an element to put the HUD together in Node. Counts what is written to the page. */
class FakeElement extends EventTarget {
  static writes = 0;
  readonly tag: string;
  children: (FakeElement | string)[] = [];
  className = '';
  #text = '';
  value = '';
  readonly style = {
    set translate(_: string) {
      FakeElement.writes++;
    },
  };
  readonly classes = new Set<string>();
  readonly classList = {
    toggle: (name: string, isOn: boolean) => {
      FakeElement.writes++;
      if (isOn) this.classes.add(name);
      else this.classes.delete(name);
    },
  };
  constructor(tag: string) {
    super();
    this.tag = tag;
  }
  append(...children: (FakeElement | string)[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: (FakeElement | string)[]) {
    FakeElement.writes++;
    this.children = children;
  }
  get valueAsNumber() {
    return Number(this.value);
  }
  get textContent(): string {
    return this.#text + this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }
  set textContent(text: string) {
    FakeElement.writes++;
    this.children = [];
    this.#text = text;
  }
  get all(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => (typeof child === 'string' ? [] : child.all))];
  }
  contains(other: unknown): boolean {
    return this.all.includes(other as FakeElement);
  }
}

describe('page', () => {
  const page = { createElement: (tag: string) => new FakeElement(tag), activeElement: null as unknown };
  const command = vi.fn();
  const weather = vi.fn();

  beforeEach(() => {
    page.activeElement = null;
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', { innerWidth: 1200 });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  function build() {
    const hud = createFlightHud({ command, weather });
    const root = hud.element as unknown as FakeElement;
    const find = (className: string) => root.all.find((item) => item.className.split(' ').includes(className))!;
    const buttons = (label: string) =>
      root.all.filter(({ tag, textContent }) => tag === 'button' && textContent === label) as unknown as HTMLButtonElement[];
    const numbers = () => find('hud-numbers').all.filter(({ tag }) => tag === 'dd').map(({ textContent }) => textContent);
    const inputs = root.all.filter(({ tag }) => tag === 'input') as unknown as HTMLInputElement[];
    return { hud, root, find, buttons, numbers, inputs };
  }

  test('the same flight writes nothing twice', () => {
    const { hud, numbers } = build();
    hud.show(calm);
    expect(numbers()).toEqual(['9.0', '12', '', '1.0', '45']);
    FakeElement.writes = 0;
    vi.advanceTimersByTime(200);
    hud.show({ ...calm, airspeed: 9.03, sticks: { ...calm.sticks } });
    expect(FakeElement.writes).toBe(0);
  });

  test('numbers wait until they can be read, but not in a pause', () => {
    const { hud, numbers } = build();
    hud.show(calm);
    vi.advanceTimersByTime(50);
    hud.show({ ...calm, airspeed: 10 });
    expect(numbers()[0]).toBe('9.0');
    hud.show({ ...calm, airspeed: 10, isPaused: true });
    expect(numbers()[0]).toBe('10.0');
    vi.advanceTimersByTime(100);
    hud.show({ ...calm, airspeed: 11 });
    expect(numbers()[0]).toBe('11.0');
  });

  test('stall in words and in the color of the speed', () => {
    const { hud, find } = build();
    const speed = find('hud-numbers').children[0] as FakeElement;
    hud.show({ ...calm, airspeed: 6.2, stallLeft: 0.8 });
    expect(speed.classes).toContain('near-stall');
    expect(find('hud-word').textContent).toBe('Left wing stalled');
    hud.show({ ...calm, stallLeft: 0.1 });
    expect(speed.classes).not.toContain('near-stall');
    expect(find('hud-word').textContent).toBe('');
  });

  test('the card comes at the end and leaves with a new flight', () => {
    const { hud, find, buttons } = build();
    const card = find('hud-end') as unknown as HTMLElement;
    hud.show(calm);
    expect(card.hidden).toBe(true);
    hud.show({ ...calm, outcome: 'crashed', stallLeft: 1, stallRight: 1 });
    expect(card.hidden).toBe(false);
    expect(card.textContent).toContain('Crashed');
    expect(find('hud-word').textContent).toBe('');
    expect(buttons('Pause')[0].disabled).toBe(true);
    // The button in the card has the focus and disappears with it.
    const again = Object.assign(buttons('Fly again')[0], { blur: vi.fn() });
    page.activeElement = again;
    hud.show(calm);
    expect(card.hidden).toBe(true);
    expect(again.blur).toHaveBeenCalledOnce();
    expect(buttons('Pause')[0].disabled).toBe(false);
  });

  test('buttons', () => {
    const { hud, buttons } = build();
    hud.show({ ...calm, isPaused: true, camera: 'chase' });
    for (const label of ['Resume', 'Restart', 'Camera', 'Edit airplane', 'Fly again']) {
      buttons(label)[0].onclick?.call(buttons(label)[0], {} as PointerEvent);
    }
    expect(command.mock.calls.flat()).toEqual(['pause', 'restart', 'camera', 'edit', 'restart']);
    expect(buttons('Camera')[0].title).toBe('Stand on the ground (C)');
  });

  test('sliders begin with the first weather and report both numbers', () => {
    const { root, inputs } = build();
    const [wind, gusts] = inputs;
    expect([wind.valueAsNumber, gusts.valueAsNumber]).toEqual([FIRST_WEATHER.speed, FIRST_WEATHER.gusts]);
    wind.value = '7';
    gusts.value = '2';
    gusts.oninput?.call(gusts, {} as InputEvent);
    expect(weather).toHaveBeenCalledExactlyOnceWith(7, 2);
    expect(root.all.filter(({ tag }) => tag === 'output').map(({ textContent }) => textContent)).toEqual(['7 m/s', 'Strong']);
  });

  test('the list of controls follows the device', () => {
    const { hud, find } = build();
    hud.show(calm);
    expect(find('hud-keys').textContent).toContain('W S');
    hud.show({ ...calm, source: 'gamepad' });
    expect(find('hud-keys').textContent).toContain('Right stick');
    expect(find('hud-keys').textContent).not.toContain('W S');
  });
});

describe('focus after a click', () => {
  const setup = () => {
    const element = Object.assign(new EventTarget(), { contains: () => true });
    const blur = vi.fn();
    vi.stubGlobal('document', { activeElement: { blur } });
    letGoAfterClick(element as unknown as HTMLElement);
    const send = (type: string, code = '') => element.dispatchEvent(Object.assign(new Event(type), { code }));
    return { send, blur };
  };
  afterEach(() => vi.unstubAllGlobals());

  test('a mouse gives it back to the airplane', () => {
    const { send, blur } = setup();
    send('pointerdown');
    expect(blur).not.toHaveBeenCalled(); // a slider is still being dragged
    send('change');
    expect(blur).toHaveBeenCalledOnce();
  });

  test('Tab, Space and arrows keep it', () => {
    const { send, blur } = setup();
    send('keyup', 'Tab');
    send('click');
    send('change');
    expect(blur).not.toHaveBeenCalled();
    // Also after the mouse was used before.
    send('pointerdown');
    send('click');
    blur.mockClear();
    send('keyup', 'Tab');
    send('change');
    expect(blur).not.toHaveBeenCalled();
  });
});

describe('the list of controls remembers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('whether it was open', () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    expect(recallKeys()).toBe(null);
    rememberKeys(false);
    expect(recallKeys()).toBe(false);
    rememberKeys(true);
    expect(recallKeys()).toBe(true);
  });

  test('or works without the storage', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fail = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail });
    expect(recallKeys()).toBe(null);
    expect(() => rememberKeys(true)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
