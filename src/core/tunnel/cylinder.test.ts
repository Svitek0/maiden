import { expect, test } from 'vitest';
import { channel } from './testChannel.ts';

/** The computers of GitHub are several times slower than a laptop. */
const SLOW = 120_000;

test('at Reynolds 100 the vortices have the right strength and pace', () => {
  const { tunnel, drag, lift, steps } = channel(24, 100, 0.05, 12);
  tunnel.step(steps(26));
  const drags: number[] = [];
  const lifts: number[] = [];
  for (let n = steps(14); n > 0; n--) {
    tunnel.step();
    drags.push(drag());
    lifts.push(lift());
  }
  const rising = lifts.flatMap((value, i) => (i > 0 && lifts[i - 1] < 0 && value >= 0 ? [i - value / (value - lifts[i - 1])] : []));
  const period = (rising[rising.length - 1] - rising[0]) / (rising.length - 1);
  expect(rising.length).toBeGreaterThanOrEqual(3);
  expect(Math.abs(Math.max(...drags) / 3.22 - 1)).toBeLessThan(0.03);
  expect(Math.abs(Math.max(...lifts) / 0.9859 - 1)).toBeLessThan(0.05);
  expect(Math.abs(steps(1) / period / 0.30188 - 1)).toBeLessThan(0.02);
}, SLOW);
