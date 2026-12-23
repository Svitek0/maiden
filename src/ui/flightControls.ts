import type { Sticks } from '../core/flight.ts';
import { type Side, type Thumb, ThumbSticks } from './thumbSticks.ts';

// Turns keys, gamepads and thumbs into the two sticks of a transmitter.

export type FlightCommand = 'pause' | 'restart' | 'camera' | 'edit';
export type FlightSource = 'keyboard' | 'gamepad' | 'touch';

/** By the place on the keyboard, so a Czech layout changes nothing. */
const STICK_KEYS: Partial<Record<string, readonly [stick: keyof Sticks, way: 1 | -1]>> = {
  ArrowRight: ['roll', 1],
  ArrowLeft: ['roll', -1],
  // The arrow down pulls the stick towards you, and that lifts the nose.
  ArrowDown: ['pitch', 1],
  ArrowUp: ['pitch', -1],
  KeyD: ['yaw', 1],
  KeyA: ['yaw', -1],
  KeyW: ['throttle', 1],
  KeyS: ['throttle', -1],
};
const COMMAND_KEYS: Partial<Record<string, FlightCommand>> = {
  KeyP: 'pause',
  Space: 'pause',
  KeyR: 'restart',
  KeyC: 'camera',
  KeyE: 'edit',
  Escape: 'edit',
};

/** A held key moves the stick to the end in this time, a released one back to the center [s]. */
const TO_END = 0.25;
const TO_CENTER = 0.12;
/** From no throttle to full [s]. */
const THROTTLE_TIME = 1.2;

const clamp = (value: number, least = -1, most = 1) => Math.max(least, Math.min(most, value));

/** Moves a stick for `dt` seconds the way the keys push it: -1, 0 or 1. */
export function ramp(place: number, way: number, dt: number): number {
  if (way !== 0 && place * way >= 0) return clamp(place + (way * dt) / TO_END);
  const left = Math.abs(place) - dt / TO_CENTER;
  if (left > 0) return Math.sign(place) * left;
  // It passed the center in the middle of the step. The rest of the time goes to the other side.
  return way === 0 ? 0 : ramp(0, way, -left * TO_CENTER);
}

/** Sticks moved by keys. */
export class KeySticks {
  readonly #held = new Set<string>();
  #sticks = { roll: 0, pitch: 0, yaw: 0 };

  /** False for a key that is already down. */
  press(code: string): boolean {
    if (this.#held.has(code)) return false;
    this.#held.add(code);
    return true;
  }

  release(code: string): void {
    this.#held.delete(code);
  }

  releaseAll(): void {
    this.#held.clear();
  }

  /** Opposite keys cancel out. */
  way(stick: keyof Sticks): number {
    let way = 0;
    for (const code of this.#held) {
      const key = STICK_KEYS[code];
      if (key?.[0] === stick) way += key[1];
    }
    return way;
  }

  move(dt: number): Omit<Sticks, 'throttle'> {
    const { roll, pitch, yaw } = this.#sticks;
    this.#sticks = {
      roll: ramp(roll, this.way('roll'), dt),
      pitch: ramp(pitch, this.way('pitch'), dt),
      yaw: ramp(yaw, this.way('yaw'), dt),
    };
    return this.#sticks;
  }
}

/** The part of a browser Gamepad that is needed here. */
export interface Pad {
  readonly index: number;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

const DEAD_ZONE = 0.06;
const EXPO = 0.3;

/** Worn sticks do not return exactly to zero. Behind the dead zone it starts from zero, without a jump. */
export const withDeadZone = (value: number): number =>
  Math.sign(value) * Math.max(0, (Math.min(1, Math.abs(value)) - DEAD_ZONE) / (1 - DEAD_ZONE)) + 0; // never -0

/** Finer around the center, still full at the end. */
export const withExpo = (value: number): number => (1 - EXPO) * value + EXPO * value ** 3;

const shaped = (value = 0) => withExpo(withDeadZone(value));

// Numbers of the standard mapping: https://www.w3.org/TR/gamepad/#remapping
const PAD_COMMANDS: readonly (readonly [button: number, command: FlightCommand])[] = [
  [9, 'pause'], // Start, Options
  [2, 'restart'], // X, square
  [3, 'camera'], // Y, triangle
  [8, 'edit'], // Back, Share
];
const LEFT_TRIGGER = 6;
const RIGHT_TRIGGER = 7;

const isStandard = ({ mapping }: Pad) => mapping === 'standard';

/** Its sticks return to the center, so the throttle is a rate here: -1 closes and 1 opens it. */
export function gamepadSticks({ axes, buttons }: Pad): Sticks {
  const pull = (trigger: number) => shaped(buttons[trigger]?.value);
  return {
    roll: shaped(axes[2]),
    pitch: shaped(axes[3]), // an axis is positive down, which is towards you
    yaw: shaped(axes[0]),
    throttle: clamp(pull(RIGHT_TRIGGER) - pull(LEFT_TRIGGER) - shaped(axes[1])),
  };
}

const TRANSMITTER_THROTTLE = 2;

/**
 * An RC transmitter over USB. Browsers do not know its axes, so this assumes the usual order of
 * EdgeTX and OpenTX: aileron, elevator, throttle, rudder. They send +1 for a stick pushed away
 * from you or to the right, so a pulled elevator is negative. It has its own expo.
 */
export function transmitterSticks({ axes }: Pad): Sticks {
  return {
    roll: withDeadZone(axes[0] ?? 0),
    pitch: withDeadZone(-(axes[1] ?? 0)),
    yaw: withDeadZone(axes[3] ?? 0),
    throttle: clamp(((axes[TRANSMITTER_THROTTLE] ?? -1) + 1) / 2, 0, 1),
  };
}

const sticksOf = (pad: Pad): Sticks => (isStandard(pad) ? gamepadSticks(pad) : transmitterSticks(pad));

/** Everything on a gamepad that a pilot moves to fly. */
const levers = (pad: Pad): number[] => [
  ...pad.axes.slice(0, 4),
  ...(isStandard(pad) ? [LEFT_TRIGGER, RIGHT_TRIGGER].map((trigger) => pad.buttons[trigger]?.value ?? 0) : []),
];

/** A smaller change is only noise or somebody bumping into the table. */
const MOVED = 0.1;

interface KnownPad {
  pad: Pad;
  /** Where the levers were when the flight began or when another device took over. */
  rest: number[];
  pressed: boolean[];
  /** The throttle of a transmitter counts only after the pilot moves it. */
  hasThrottle: boolean;
}

const know = (pad: Pad): KnownPad => ({
  pad,
  rest: levers(pad),
  pressed: pad.buttons.map(({ pressed }) => pressed),
  hasThrottle: false,
});

/** Some browsers say zero for everything until the first message from a transmitter comes. */
const isSilent = (pad: Pad) => !isStandard(pad) && pad.axes.every((value) => value === 0);

/** Keys that belong to a focused slider, text or button and not to the airplane. */
function belongsToFocus(code: string): boolean {
  const tag = document.activeElement?.tagName ?? '';
  return ['INPUT', 'SELECT', 'TEXTAREA'].includes(tag) || (code === 'Space' && ['BUTTON', 'SUMMARY'].includes(tag));
}

/** Keyboard, gamepads and a touch screen together. The one that moved last flies the airplane. */
export class FlightControls {
  readonly #onCommand: (command: FlightCommand) => void;
  readonly #keys = new KeySticks();
  readonly #pads = new Map<number, KnownPad>();
  readonly #thumbs = new ThumbSticks();
  /** What flies when no gamepad does. */
  #usual: 'keyboard' | 'touch';
  /** A number is the index of a gamepad. */
  #pilot: 'keyboard' | 'touch' | number;
  #throttle = 0;
  /** Removes the listeners. Null when nobody flies. */
  #listening: AbortController | null = null;

  /** `first` is what flies until something else moves. */
  constructor(onCommand: (command: FlightCommand) => void, first: 'keyboard' | 'touch' = 'keyboard') {
    this.#onCommand = onCommand;
    this.#usual = this.#pilot = first;
  }

  /** For the HUD: what the pilot flies with now. */
  get source(): FlightSource {
    return typeof this.#pilot === 'number' ? 'gamepad' : this.#pilot;
  }

  /** The thumb on a stick of the touch screen, or null. */
  thumb(side: Side): Thumb | null {
    return this.#thumbs.on(side);
  }

  /** A thumb anywhere in the zone moves the stick of that side. Called once. */
  watchThumbs(zones: Record<Side, HTMLElement>): void {
    for (const side of ['left', 'right'] as const) {
      const zone = zones[side];
      zone.addEventListener('pointerdown', (event) => {
        // A mouse has nothing to do here, unless it stands for a finger.
        if (!this.#listening || (event.pointerType === 'mouse' && this.source !== 'touch')) return;
        if (!this.#thumbs.press(event.pointerId, side, [event.clientX, event.clientY], this.#throttle)) return;
        zone.setPointerCapture(event.pointerId); // the thumb may slide out of the zone
        this.#handOver('touch');
      });
      zone.addEventListener('pointermove', (event) => this.#thumbs.move(event.pointerId, [event.clientX, event.clientY]));
      // Comes after every end: a lifted thumb, a gesture of the system, or a zone that got hidden.
      zone.addEventListener('lostpointercapture', (event) => this.#thumbs.release(event.pointerId));
    }
  }

  /** Starts listening. `throttle` is where the throttle begins. Can be called again for a new flight. */
  start(throttle: number): void {
    this.#throttle = clamp(throttle, 0, 1);
    this.#pads.clear();
    this.#thumbs.releaseAll(); // the left one would bring the old throttle
    if (this.#listening) return;
    // The button that started the flight would keep Space for itself.
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.#listening = new AbortController();
    const { signal } = this.#listening;
    window.addEventListener('keydown', this.#onKeyDown, { signal });
    window.addEventListener('keyup', ({ code }) => this.#keys.release(code), { signal });
    // Nobody tells about keys released in another window.
    window.addEventListener('blur', () => this.#keys.releaseAll(), { signal });
    document.addEventListener('visibilitychange', () => document.hidden && this.#keys.releaseAll(), { signal });
  }

  stop(): void {
    this.#listening?.abort();
    this.#listening = null;
    this.#keys.releaseAll();
    this.#thumbs.releaseAll();
    this.#pads.clear();
  }

  /**
   * Sticks after `dt` seconds. Called once per frame, in a pause with zero: the buttons of
   * a gamepad are read here too, so without it Start could not end the pause.
   */
  read(dt: number): Sticks {
    const commands = this.#listening ? this.#watchPads() : [];
    const keys = { ...this.#keys.move(dt), throttle: this.#keys.way('throttle') };
    if (this.#pilot === 'touch') {
      const { throttle, ...sticks } = this.#thumbs.read();
      if (dt > 0) this.#throttle = throttle ?? this.#throttle;
      return this.#finish(sticks, commands);
    }
    const known = this.#pilot === 'keyboard' ? undefined : this.#pads.get(this.#pilot);
    const { throttle, ...sticks } = known ? sticksOf(known.pad) : keys;
    if (!known || isStandard(known.pad)) {
      this.#throttle = clamp(this.#throttle + (throttle * dt) / THROTTLE_TIME, 0, 1);
    } else if (known.hasThrottle) {
      this.#throttle = throttle;
    }
    return this.#finish(sticks, commands);
  }

  #finish(sticks: Omit<Sticks, 'throttle'>, commands: readonly FlightCommand[]): Sticks {
    const result = { ...sticks, throttle: this.#throttle };
    // Last, because a command may start a new flight or stop this one.
    for (const command of commands) this.#onCommand(command);
    return result;
  }

  #onKeyDown = (event: KeyboardEvent): void => {
    const { code } = event;
    // While Cmd is held, macOS does not tell about released keys.
    if (event.metaKey) this.#keys.releaseAll();
    if (event.ctrlKey || event.metaKey || event.altKey || belongsToFocus(code)) return;
    const command = COMMAND_KEYS[code];
    if (!command && !STICK_KEYS[code]) return;
    event.preventDefault(); // arrows and Space would scroll the page
    if (!command) {
      if (this.#keys.press(code)) this.#handOver('keyboard');
    } else if (!event.repeat) {
      this.#onCommand(command);
    }
  };

  /** Notices what moved on the gamepads since the last frame and returns commands from their buttons. */
  #watchPads(): FlightCommand[] {
    const commands: FlightCommand[] = [];
    // Missing on pages without https.
    const found = [...(navigator.getGamepads?.() ?? [])].filter(
      (pad): pad is Gamepad => pad !== null && pad.connected && !isSilent(pad),
    );
    for (const index of this.#pads.keys()) {
      if (!found.some((pad) => pad.index === index)) this.#pads.delete(index);
    }
    for (const pad of found) {
      const known = this.#pads.get(pad.index);
      if (!known) {
        // What is held or deflected already was not done for this flight.
        this.#pads.set(pad.index, know(pad));
        continue;
      }
      const wasPressed = known.pressed;
      known.pad = pad;
      known.pressed = pad.buttons.map(({ pressed }) => pressed);
      if (isStandard(pad)) {
        for (const [button, command] of PAD_COMMANDS) {
          if (known.pressed[button] && !wasPressed[button]) commands.push(command);
        }
      }
      const moved = levers(pad).map((value, i) => Math.abs(value - (known.rest[i] ?? 0)) > MOVED);
      known.hasThrottle ||= !isStandard(pad) && moved[TRANSMITTER_THROTTLE];
      if (this.#pilot !== pad.index && moved.includes(true)) this.#handOver(pad.index);
    }
    if (typeof this.#pilot === 'number' && !this.#pads.has(this.#pilot)) this.#pilot = this.#usual;
    return commands;
  }

  #handOver(pilot: 'keyboard' | 'touch' | number): void {
    if (pilot === this.#pilot) return;
    this.#pilot = pilot;
    if (typeof pilot !== 'number') this.#usual = pilot;
    // The others have to move again to get the airplane back.
    for (const [index, known] of this.#pads) {
      if (index === pilot) continue;
      known.rest = levers(known.pad);
      known.hasThrottle = false;
    }
  }
}
