import type { Sticks } from '../core/flight.ts';

// Two sticks on a touch screen, mode 2: throttle and rudder on the left, elevator and ailerons on the right.

export type Side = 'left' | 'right';
export type Point = readonly [x: number, y: number];

export interface Thumb {
  side: Side;
  /** Middle of the stick on the screen [px]. */
  center: Point;
  /** From -1 to 1, right and down as on the screen. */
  place: Point;
}

/** From the middle of a stick to its end [px]. The styles draw it in the same size. */
export const TRAVEL = 55;
/** A thumb that moves the throttle never goes quite straight. That must not kick the rudder. */
const RUDDER_DEAD_ZONE = 0.2;
const EXPO = 0.4;

const clamp = (value: number) => Math.max(-1, Math.min(1, value));

function shaped(value: number, deadZone = 0): number {
  const moved = (Math.sign(value) * Math.max(0, Math.abs(value) - deadZone)) / (1 - deadZone);
  return (1 - EXPO) * moved + EXPO * moved ** 3 + 0; // never -0
}

/** Thumbs by the ids of their pointers. */
export class ThumbSticks {
  readonly #thumbs = new Map<number, Thumb>();

  get isHeld(): boolean {
    return this.#thumbs.size > 0;
  }

  /** Null when no thumb is on that side. */
  on(side: Side): Thumb | null {
    return [...this.#thumbs.values()].find((thumb) => thumb.side === side) ?? null;
  }

  /**
   * The stick comes under the thumb, wherever it touches, so nothing jumps: the right one with its
   * middle, the left one with the throttle where it is now. False when the side has a thumb already.
   */
  press(id: number, side: Side, [x, y]: Point, throttle: number): boolean {
    if (this.on(side)) return false;
    const place: Point = [0, side === 'left' ? 1 - 2 * throttle : 0];
    this.#thumbs.set(id, { side, place, center: [x, y - place[1] * TRAVEL] });
    return true;
  }

  move(id: number, [x, y]: Point): void {
    const thumb = this.#thumbs.get(id);
    if (thumb) thumb.place = [clamp((x - thumb.center[0]) / TRAVEL), clamp((y - thumb.center[1]) / TRAVEL)];
  }

  release(id: number): void {
    this.#thumbs.delete(id);
  }

  releaseAll(): void {
    this.#thumbs.clear();
  }

  /** Springs return everything but the throttle to the middle. Its null means that nobody holds it. */
  read(): Omit<Sticks, 'throttle'> & { throttle: number | null } {
    const [left, right] = [this.on('left')?.place, this.on('right')?.place];
    return {
      roll: shaped(right?.[0] ?? 0),
      pitch: shaped(right?.[1] ?? 0), // down is towards you, and that lifts the nose
      yaw: shaped(left?.[0] ?? 0, RUDDER_DEAD_ZONE),
      throttle: left ? (1 - left[1]) / 2 : null,
    };
  }
}
