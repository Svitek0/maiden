import { expect, test } from 'vitest';
import { trainer } from '../core/templates.ts';
import { USUAL_SPREAD } from '../core/throws.ts';
import { type Series, ThrowsQueue } from './throwsQueue.ts';

const series = (name: string, span = 1): Series => ({
  design: { ...trainer, name, wing: { ...trainer.wing, span } },
  spread: USUAL_SPREAD,
  pilot: 'none',
});
const finish = (work: NonNullable<ReturnType<ThrowsQueue['next']>>) =>
  work.done({ throws: work.request.seeds.map((seed) => ({ seed, isUp: seed % 2 === 0, path: new Float32Array(3) })) });

test('goes round all series, the first one ahead, until every throw is started once', () => {
  const queue = new ThrowsQueue();
  const [first, second] = [series('a', 1), series('b', 2)];
  queue.want([first, second], 50);
  const order: string[] = [];
  const seeds: Record<string, number[]> = { a: [], b: [] };
  for (let work = queue.next(); work; work = queue.next()) {
    order.push(work.request.design.name);
    seeds[work.request.design.name].push(...work.request.seeds);
    finish(work);
  }
  expect(order.join('')).toBe(`${'aaaaabbbbb'.repeat(2)}aaabbb`);
  expect(seeds.a).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  expect(seeds.b).toEqual(seeds.a);
  expect(queue.results(first).results.map((result) => result?.seed)).toEqual(seeds.a);
});

test('keeps old results, whatever the design is called', () => {
  const queue = new ThrowsQueue();
  queue.want([series('before')], 4);
  finish(queue.next()!);
  queue.want([series('other', 3)], 4);
  finish(queue.next()!);
  queue.want([series('renamed')], 8);
  expect(queue.results(series('renamed')).results.length).toBe(4);
  expect(queue.next()!.request.seeds).toEqual([5, 6, 7, 8]);
  expect(queue.next()).toBeNull();
});

test('late results of a series nobody wants now find their place, results may come in any order', () => {
  const queue = new ThrowsQueue();
  queue.want([series('a')], 8);
  const [early, late] = [queue.next()!, queue.next()!];
  queue.want([series('b', 2)], 4);
  finish(late);
  expect(0 in queue.results(series('a')).results).toBe(false);
  finish(early);
  expect(queue.results(series('a')).results.map((result) => result?.seed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});

test('stops a series that cannot fly and goes on with the rest', () => {
  const queue = new ThrowsQueue();
  queue.want([series('bad'), series('good', 2)], 8);
  queue.next()!.done({ error: 'no wing' });
  expect(queue.results(series('bad')).error).toBe('no wing');
  expect(queue.next()!.request.design.name).toBe('good');
});

test('does not remember everything forever', () => {
  const queue = new ThrowsQueue();
  for (let i = 1; i <= 100; i++) {
    queue.want([series('x', i)], 4);
    finish(queue.next()!);
  }
  expect(queue.results(series('x', 100)).results.length).toBe(4);
  expect(queue.results(series('x', 1)).results.length).toBe(0);
});
