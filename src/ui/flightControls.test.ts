import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TRAVEL } from './thumbSticks.ts';
import {
  type FlightCommand,
  FlightControls,
  gamepadSticks,
  KeySticks,
  type Pad,
  ramp,
  transmitterSticks,
  withDeadZone,
  withExpo,
} from './flightControls.ts';

const FRAME = 1 / 60;

// The tests run without a browser. These are the few parts of it that the controls use.
const page = {
  window: new EventTarget(),
  document: Object.assign(new EventTarget(), { hidden: false, activeElement: null as unknown }),
  pads: [] as (Pad | null)[],
};
let commands: FlightCommand[] = [];
let controls: FlightControls;

beforeEach(() => {
  page.window = new EventTarget();
  page.document = Object.assign(new EventTarget(), { hidden: false, activeElement: null });
  page.pads = [];
  vi.stubGlobal('window', page.window);
  vi.stubGlobal('document', page.document);
  vi.stubGlobal('navigator', { getGamepads: () => page.pads });
  commands = [];
  controls = new FlightControls((command) => commands.push(command));
  controls.start(0.5);
});
afterEach(() => {
  controls.stop();
  vi.unstubAllGlobals();
});

function key(type: 'keydown' | 'keyup', code: string, more: Partial<KeyboardEvent> = {}): Event {
  const event = Object.assign(new Event(type, { cancelable: true }), { code, ...more });
  page.window.dispatchEvent(event);
  return event;
}
const down = (code: string, more?: Partial<KeyboardEvent>) => key('keydown', code, more);
const up = (code: string) => key('keyup', code);
const focus = (tagName: string) => (page.document.activeElement = { tagName });

/** Reads the sticks for a while, frame by frame. */
function hold(seconds: number) {
  let sticks = controls.read(0);
  for (let i = 0; i < Math.round(seconds / FRAME); i++) sticks = controls.read(FRAME);
  return sticks;
}

const pad = (mapping: string, axes: number[], pressed: Record<number, number> = {}, index = 0): Pad => ({
  index,
  connected: true,
  mapping,
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (pressed[i] ?? 0) > 0.5, value: pressed[i] ?? 0 })),
});
const gamepad = (axes: number[] = [0, 0, 0, 0], pressed: Record<number, number> = {}) => pad('standard', axes, pressed);
const transmitter = (axes: number[]) => pad('', axes);

describe('a stick moved by keys', () => {
  test('gets to the end in 0.25 s and back in 0.12 s', () => {
    expect(ramp(0, 1, 0.125)).toBeCloseTo(0.5, 12);
    expect(ramp(0, -1, 0.25)).toBeCloseTo(-1, 12);
    expect(ramp(1, 1, 1)).toBe(1);
    expect(ramp(1, 0, 0.06)).toBeCloseTo(0.5, 12);
    expect(ramp(-1, 0, 0.06)).toBeCloseTo(-0.5, 12);
    expect(ramp(-1, 0, 0.13)).toBe(0);
  });

  test('to the other side it first returns to the center', () => {
    expect(ramp(1, -1, 0.06)).toBeCloseTo(0.5, 12);
    expect(ramp(1, -1, 0.12 + 0.125)).toBeCloseTo(-0.5, 12);
  });

  test('does not depend on the frame rate', () => {
    let place = 0.8;
    for (let i = 0; i < 20; i++) place = ramp(place, -1, 0.01);
    expect(place).toBeCloseTo(ramp(0.8, -1, 0.2), 12);
  });

  test('opposite keys cancel out', () => {
    const keys = new KeySticks();
    keys.press('ArrowLeft');
    expect(keys.move(1).roll).toBe(-1);
    keys.press('ArrowRight');
    expect(keys.move(1).roll).toBe(0);
    keys.release('ArrowLeft');
    expect(keys.move(1).roll).toBe(1);
  });
});

describe('keyboard', () => {
  test.each([
    ['ArrowRight', { roll: 1 }],
    ['ArrowLeft', { roll: -1 }],
    ['ArrowDown', { pitch: 1 }],
    ['ArrowUp', { pitch: -1 }],
    ['KeyD', { yaw: 1 }],
    ['KeyA', { yaw: -1 }],
    ['KeyW', { throttle: 1 }],
    ['KeyS', { throttle: 0 }],
  ])('%s', (code, change) => {
    expect(down(code).defaultPrevented).toBe(true);
    expect(hold(1)).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5, ...change });
  });

  test('the throttle takes 1.2 s and stays where it is', () => {
    controls.start(0);
    down('KeyW');
    expect(hold(0.6).throttle).toBeCloseTo(0.5, 9);
    up('KeyW');
    expect(hold(1).throttle).toBeCloseTo(0.5, 9);
  });

  test('nothing moves in a pause', () => {
    down('KeyW');
    down('ArrowLeft');
    expect(controls.read(0)).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
  });

  test('commands come once per press', () => {
    for (const code of ['KeyP', 'Space', 'KeyR', 'KeyC', 'KeyE', 'Escape']) {
      expect(down(code).defaultPrevented).toBe(true);
      expect(down(code, { repeat: true }).defaultPrevented).toBe(true);
      up(code);
    }
    hold(0.1);
    expect(commands).toEqual(['pause', 'pause', 'restart', 'camera', 'edit', 'edit']);
  });

  test('other keys are left alone', () => {
    expect(down('Tab').defaultPrevented).toBe(false);
    expect(down('KeyZ').defaultPrevented).toBe(false);
  });

  test.each(['INPUT', 'SELECT', 'TEXTAREA'])('%s with the focus keeps its keys', (tagName) => {
    focus(tagName);
    for (const code of ['ArrowLeft', 'KeyW', 'KeyR', 'Space']) expect(down(code).defaultPrevented).toBe(false);
    expect(hold(1)).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
    expect(commands).toEqual([]);
  });

  test('a focused button keeps only Space', () => {
    focus('BUTTON');
    expect(down('Space').defaultPrevented).toBe(false);
    down('ArrowLeft');
    down('KeyC');
    expect(hold(1).roll).toBe(-1);
    expect(commands).toEqual(['camera']);
  });

  test('a key is released even when a slider has got the focus', () => {
    down('ArrowLeft');
    focus('INPUT');
    up('ArrowLeft');
    expect(hold(1).roll).toBe(0);
  });

  test.each(['ctrlKey', 'metaKey', 'altKey'] as const)('shortcuts with %s are not for the airplane', (modifier) => {
    expect(down('KeyR', { [modifier]: true }).defaultPrevented).toBe(false);
    expect(down('ArrowLeft', { [modifier]: true }).defaultPrevented).toBe(false);
    expect(hold(1).roll).toBe(0);
    expect(commands).toEqual([]);
  });

  test('Cmd releases the keys, because macOS hides their release', () => {
    down('ArrowLeft');
    down('MetaLeft', { metaKey: true });
    expect(hold(1).roll).toBe(0);
  });

  test('nothing stays pressed when the window loses the focus or gets hidden', () => {
    down('ArrowLeft');
    page.window.dispatchEvent(new Event('blur'));
    expect(hold(1).roll).toBe(0);

    down('KeyD');
    page.document.dispatchEvent(new Event('visibilitychange'));
    expect(hold(1).yaw).toBe(1); // it got visible, nothing to do
    page.document.hidden = true;
    page.document.dispatchEvent(new Event('visibilitychange'));
    expect(hold(1).yaw).toBe(0);
  });

  test('a new flight keeps held keys and does not listen twice', () => {
    down('ArrowLeft');
    controls.start(0.2);
    expect(hold(1)).toEqual({ roll: -1, pitch: 0, yaw: 0, throttle: 0.2 });
    down('KeyC');
    expect(commands).toEqual(['camera']);
  });

  test('after the end the keys belong to the editor again', () => {
    down('ArrowLeft');
    controls.stop();
    expect(down('KeyR').defaultPrevented).toBe(false);
    expect(hold(1).roll).toBe(0);
    expect(commands).toEqual([]);
  });

  test('the start takes the focus from the button that caused it', () => {
    controls.stop();
    const blur = vi.fn();
    page.document.activeElement = { tagName: 'BUTTON', blur };
    controls.start(0);
    expect(blur).toHaveBeenCalledOnce();
  });
});

describe('dead zone and expo', () => {
  test('starts from zero without a jump and ends full', () => {
    expect(withDeadZone(0.06)).toBe(0);
    expect(withDeadZone(-0.05)).toBe(0);
    expect(withDeadZone(0.061)).toBeCloseTo(0.001 / 0.94, 12);
    expect(withDeadZone(1)).toBe(1);
    expect(withDeadZone(-1.01)).toBe(-1);
    expect(withDeadZone(-0.53)).toBeCloseTo(-0.5, 12);
  });

  test('expo is finer in the center and full at the end', () => {
    expect(withExpo(0.1)).toBeCloseTo(0.0703, 12);
    expect(withExpo(1)).toBe(1);
    expect(withExpo(-1)).toBe(-1);
  });
});

describe('gamepad', () => {
  test('right stick right and towards you: rolls right, nose up', () => {
    expect(gamepadSticks(gamepad([0, 0, 1, 1]))).toEqual({ roll: 1, pitch: 1, yaw: 0, throttle: 0 });
  });

  test('left stick right and away from you: yaws right, opens the throttle', () => {
    expect(gamepadSticks(gamepad([1, -1, 0, 0]))).toEqual({ roll: 0, pitch: 0, yaw: 1, throttle: 1 });
  });

  test('right trigger opens the throttle, left one closes it', () => {
    expect(gamepadSticks(gamepad([0, 0, 0, 0], { 7: 1 })).throttle).toBe(1);
    expect(gamepadSticks(gamepad([0, 0, 0, 0], { 6: 1 })).throttle).toBe(-1);
  });

  test('flies the airplane, and the throttle stays after the trigger is released', () => {
    page.pads = [gamepad()];
    controls.read(FRAME);
    page.pads = [gamepad([0, 0, -1, 0], { 7: 1 })];
    const sticks = hold(0.3);
    expect(sticks.roll).toBe(-1);
    expect(sticks.throttle).toBeCloseTo(0.75, 9);
    expect(controls.source).toBe('gamepad');
    page.pads = [gamepad()];
    expect(hold(1).throttle).toBeCloseTo(0.75, 9);
  });

  test('a button is one command, however long it is held', () => {
    page.pads = [gamepad()];
    controls.read(FRAME);
    for (const button of [9, 2, 3, 8]) {
      page.pads = [gamepad([0, 0, 0, 0], { [button]: 1 })];
      hold(0.5);
      page.pads = [gamepad()];
      hold(0.1);
    }
    expect(commands).toEqual(['pause', 'restart', 'camera', 'edit']);
  });

  test('a button works in a pause and does not repeat when it starts a new flight', () => {
    const seen: FlightCommand[] = [];
    const restarting = new FlightControls((command) => {
      seen.push(command);
      restarting.start(0.3);
    });
    restarting.start(0.5);
    page.pads = [gamepad()];
    restarting.read(0);
    page.pads = [gamepad([0, 0, 0, 0], { 2: 1 })];
    for (let i = 0; i < 5; i++) restarting.read(0);
    expect(seen).toEqual(['restart']);
    expect(restarting.read(0).throttle).toBe(0.3);
    restarting.stop();
  });
});

describe('RC transmitter over USB', () => {
  test('aileron, elevator, throttle, rudder', () => {
    expect(transmitterSticks(transmitter([1, 0, -1, 0]))).toEqual({ roll: 1, pitch: 0, yaw: 0, throttle: 0 });
    expect(transmitterSticks(transmitter([0, 0, 0, 1]))).toEqual({ roll: 0, pitch: 0, yaw: 1, throttle: 0.5 });
    expect(transmitterSticks(transmitter([0, 0, 1, 0])).throttle).toBe(1);
  });

  test('a stick pulled towards you lifts the nose', () => {
    expect(transmitterSticks(transmitter([0, -1, 0, 0])).pitch).toBe(1);
    expect(transmitterSticks(transmitter([0, 1, 0, 0])).pitch).toBe(-1);
  });

  test('the throttle counts only after it is moved, then it is where the stick is', () => {
    page.pads = [transmitter([0, 0, -1, 0])];
    controls.read(FRAME);
    page.pads = [transmitter([0.5, 0, -1, 0])];
    expect(controls.read(FRAME).throttle).toBe(0.5);
    expect(controls.source).toBe('gamepad');
    page.pads = [transmitter([0.5, 0, -0.6, 0])];
    expect(controls.read(FRAME).throttle).toBeCloseTo(0.2, 12);
    page.pads = [transmitter([0.5, 0, -1, 0])];
    expect(controls.read(FRAME).throttle).toBe(0);
  });

  test('its first message is not a move', () => {
    page.pads = [transmitter([0, 0, 0, 0])];
    controls.read(FRAME);
    page.pads = [transmitter([0.001, 0, -1, 0])];
    controls.read(FRAME);
    expect(controls.read(FRAME).throttle).toBe(0.5);
    expect(controls.source).toBe('keyboard');
  });

  test('its switches are not commands', () => {
    page.pads = [transmitter([0, 0, -1, 0])];
    controls.read(FRAME);
    page.pads = [pad('', [0, 0, -1, 0], { 2: 1, 3: 1, 8: 1, 9: 1 })];
    controls.read(FRAME);
    expect(commands).toEqual([]);
  });
});

describe('the device that moved last flies', () => {
  test.each([
    ['a worn gamepad', [gamepad([0.09, 0.2, -0.15, 0.08]), gamepad([0.12, 0.17, -0.1, 0.05])]],
    ['a transmitter with closed throttle', [transmitter([0.02, 0, -1, 0]), transmitter([0, 0.03, -0.98, 0])]],
  ])('%s on the table does not disturb the keyboard', (_, [before, after]) => {
    page.pads = [before];
    controls.read(FRAME);
    down('ArrowLeft');
    hold(0.5);
    page.pads = [after];
    expect(hold(0.5)).toEqual({ roll: -1, pitch: 0, yaw: 0, throttle: 0.5 });
    expect(controls.source).toBe('keyboard');
  });

  test('from the gamepad to a key and back', () => {
    page.pads = [gamepad()];
    controls.read(FRAME);
    page.pads = [gamepad([0, 0, 1, 0])];
    expect(controls.read(FRAME).roll).toBe(1);

    down('ArrowLeft');
    expect(controls.source).toBe('keyboard');
    // The stick is still held, but it does not move.
    expect(hold(1).roll).toBe(-1);

    page.pads = [gamepad([0, 0, 0.5, 0])];
    expect(controls.read(FRAME).roll).toBeGreaterThan(0);
    // The key is still held too, and its repeats do not take the airplane back.
    down('ArrowLeft', { repeat: true });
    expect(controls.source).toBe('gamepad');
  });

  test('after a disconnected gamepad the keyboard goes on with the same throttle', () => {
    page.pads = [transmitter([0, 0, -1, 0])];
    controls.read(FRAME);
    page.pads = [transmitter([0, 0, 0.4, 0])];
    controls.read(FRAME);
    page.pads = [null];
    expect(controls.read(FRAME)).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: 0.7 });
    expect(controls.source).toBe('keyboard');
  });

  test('the next flight begins with the same device and its own throttle', () => {
    page.pads = [transmitter([0, 0, -1, 0])];
    controls.read(FRAME);
    page.pads = [transmitter([0.5, 0, -0.5, 0])];
    controls.read(FRAME);
    controls.start(0.4);
    expect(controls.read(FRAME).throttle).toBe(0.4);
    expect(controls.source).toBe('gamepad');
  });

  test('works in a browser without gamepads', () => {
    vi.stubGlobal('navigator', {});
    down('ArrowRight');
    expect(hold(1).roll).toBe(1);
  });
});

describe('touch screen', () => {
  const fakeZones = () => {
    const zone = () => Object.assign(new EventTarget(), { setPointerCapture: vi.fn() });
    return { left: zone(), right: zone() };
  };
  let zones: ReturnType<typeof fakeZones>;
  const watch = (watching: FlightControls) => watching.watchThumbs(zones as unknown as Record<'left' | 'right', HTMLElement>);
  const thumb = (type: string, side: 'left' | 'right', x: number, y: number, pointerType = 'touch') =>
    zones[side].dispatchEvent(
      Object.assign(new Event(type), { pointerId: side === 'left' ? 1 : 2, clientX: x, clientY: y, pointerType }),
    );

  beforeEach(() => {
    zones = fakeZones();
    watch(controls);
  });

  test('a thumb takes the airplane from the keyboard and nothing jumps', () => {
    thumb('pointerdown', 'left', 80, 600);
    thumb('pointerdown', 'right', 300, 600);
    expect(controls.source).toBe('touch');
    expect(controls.read(FRAME)).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
  });

  test('a lifted thumb leaves the throttle where it was and lets the rest go to the middle', () => {
    thumb('pointerdown', 'left', 80, 600);
    thumb('pointermove', 'left', 80, 600 - TRAVEL / 2);
    thumb('pointerdown', 'right', 300, 600);
    thumb('pointermove', 'right', 300 + TRAVEL, 600);
    expect(controls.read(FRAME)).toEqual({ roll: 1, pitch: 0, yaw: 0, throttle: 0.75 });
    thumb('lostpointercapture', 'left', 0, 0);
    thumb('lostpointercapture', 'right', 0, 0);
    expect(hold(0.5)).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: 0.75 });
    expect(controls.source).toBe('touch');
  });

  test('a key takes the airplane back with the same throttle', () => {
    thumb('pointerdown', 'left', 80, 600);
    thumb('pointermove', 'left', 80, 600 - TRAVEL);
    controls.read(FRAME);
    down('ArrowLeft');
    expect(controls.source).toBe('keyboard');
    expect(hold(1)).toEqual({ roll: -1, pitch: 0, yaw: 0, throttle: 1 });
  });

  test('a mouse next to a keyboard is not a thumb, but on a touch screen it is', () => {
    thumb('pointerdown', 'right', 300, 600, 'mouse');
    expect(controls.source).toBe('keyboard');
    const phone = new FlightControls(() => {}, 'touch');
    zones = fakeZones();
    watch(phone);
    phone.start(0.5);
    thumb('pointerdown', 'right', 300, 600, 'mouse');
    expect(phone.thumb('right')).not.toBeNull();
    phone.stop();
  });

  test('a new flight begins with its own throttle, even under a thumb from the last one', () => {
    thumb('pointerdown', 'left', 80, 600);
    thumb('pointermove', 'left', 80, 600 + TRAVEL);
    controls.start(0.7);
    expect(controls.thumb('left')).toBeNull();
    expect(controls.read(FRAME).throttle).toBe(0.7);
  });

  test('after the flight a touch does nothing', () => {
    controls.stop();
    thumb('pointerdown', 'right', 300, 600);
    expect(controls.thumb('right')).toBeNull();
  });

  test('after a disconnected gamepad a phone goes back to the thumbs', () => {
    const phone = new FlightControls(() => {}, 'touch');
    phone.start(0.5);
    page.pads = [gamepad()];
    phone.read(FRAME);
    page.pads = [gamepad([0, 0, 1, 0])];
    phone.read(FRAME);
    expect(phone.source).toBe('gamepad');
    page.pads = [null];
    phone.read(FRAME);
    expect(phone.source).toBe('touch');
    phone.stop();
  });
});
