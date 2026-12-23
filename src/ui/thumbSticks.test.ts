import { beforeEach, expect, test } from 'vitest';
import { ThumbSticks, TRAVEL } from './thumbSticks.ts';

let sticks: ThumbSticks;
beforeEach(() => {
  sticks = new ThumbSticks();
});

test.each([0, 0.3, 0.72, 1])('a touch moves nothing, not even a throttle at %s', (throttle) => {
  sticks.press(1, 'left', [80, 600], throttle);
  sticks.press(2, 'right', [300, 620], throttle);
  const read = sticks.read();
  expect(read).toMatchObject({ roll: 0, pitch: 0, yaw: 0 });
  expect(read.throttle).toBeCloseTo(throttle, 12);
});

test('right thumb: to the right rolls right, down lifts the nose', () => {
  sticks.press(1, 'right', [300, 600], 0.5);
  sticks.move(1, [300 + TRAVEL, 600]);
  expect(sticks.read()).toEqual({ roll: 1, pitch: 0, yaw: 0, throttle: null });
  sticks.move(1, [300, 600 + 2 * TRAVEL]); // further than the stick goes
  expect(sticks.read()).toEqual({ roll: 0, pitch: 1, yaw: 0, throttle: null });
});

test('left thumb: up opens the throttle, to the right turns the rudder right', () => {
  sticks.press(1, 'left', [80, 600], 0.5);
  sticks.move(1, [80, 600 - TRAVEL]);
  expect(sticks.read()).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: 1 });
  sticks.move(1, [80 + TRAVEL, 600]);
  expect(sticks.read()).toEqual({ roll: 0, pitch: 0, yaw: 1, throttle: 0.5 });
});

test('a crooked move of the throttle leaves the rudder alone, a bit more starts it without a jump', () => {
  sticks.press(1, 'left', [0, 0], 0.5);
  sticks.move(1, [0.19 * TRAVEL, -30]);
  expect(sticks.read().yaw).toBe(0);
  sticks.move(1, [0.21 * TRAVEL, -30]);
  expect(sticks.read().yaw).toBeGreaterThan(0);
  expect(sticks.read().yaw).toBeLessThan(0.02);
});

test('finer around the middle', () => {
  sticks.press(1, 'right', [0, 0], 0.5);
  sticks.move(1, [0.1 * TRAVEL, 0]);
  expect(sticks.read().roll).toBeCloseTo(0.0604, 9);
});

test('a released stick returns to the middle, and nobody holds the throttle', () => {
  sticks.press(1, 'left', [80, 600], 0.5);
  sticks.press(2, 'right', [300, 600], 0.5);
  sticks.move(1, [120, 560]);
  sticks.move(2, [340, 560]);
  expect(sticks.isHeld).toBe(true);
  sticks.release(2);
  expect(sticks.read()).toMatchObject({ roll: 0, pitch: 0 });
  sticks.release(1);
  expect(sticks.read()).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: null });
  expect(sticks.isHeld).toBe(false);
});

test('a second finger on the same side changes nothing', () => {
  sticks.press(1, 'right', [300, 600], 0.5);
  sticks.move(1, [300 + TRAVEL, 600]);
  expect(sticks.press(2, 'right', [200, 500], 0.5)).toBe(false);
  sticks.move(2, [0, 0]);
  sticks.release(2);
  expect(sticks.read().roll).toBe(1);
});
