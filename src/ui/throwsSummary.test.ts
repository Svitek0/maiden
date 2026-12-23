import { describe, expect, test } from 'vitest';
import type { ThrowResult } from '../core/throws.ts';
import { difference, differenceSentence, falling, flying, noCauseSentence, pilotSentence, ranked, type Tally } from './throwsSummary.ts';

/** 'u' stayed up, 'd' fell down, '.' is still in the air. */
const throws = (text: string): (ThrowResult | undefined)[] =>
  [...text].map((c, i) => (c === '.' ? undefined : { seed: i + 1, isUp: c === 'u', path: new Float32Array(3) }));
const tally = (value: number, low: number, high: number, count = 200): Tally => ({ value, low, high, count });

describe('shares', () => {
  test('count only what has landed', () => {
    expect(flying(throws('uud.u..'))).toMatchObject({ value: 0.75, count: 4 });
    expect(falling(throws('uud.u..'))).toMatchObject({ value: 0.25, count: 4 });
    expect(flying([])).toMatchObject({ value: 0, low: 0, high: 1, count: 0 });
    expect(falling([])).toMatchObject({ value: 0, low: 0, high: 1, count: 0 });
  });

  test('falling is the mirror of flying, with its interval', () => {
    const [up, down] = [flying(throws('uuudd')), falling(throws('uuudd'))];
    expect(down.low).toBeCloseTo(1 - up.high, 12);
    expect(down.high).toBeCloseTo(1 - up.low, 12);
  });

  test('two airplanes are compared throw by throw', () => {
    expect(difference(throws('uuudd.u'), throws('uddud u'.replace(' ', '.')))).toMatchObject({ value: 1 / 6, count: 6 });
    expect(difference(throws('ud'), throws('du')).value).toBe(0);
  });
});

describe('words', () => {
  test('say which one is better only when the interval does', () => {
    expect(differenceSentence(tally(0.12, 0.05, 0.19), 'the trainer')).toBe('Better than the trainer by 12 points (5 to 19).');
    expect(differenceSentence(tally(-0.12, -0.19, -0.05), 'the trainer')).toBe('Worse than the trainer by 12 points (5 to 19).');
    expect(differenceSentence(tally(0.02, -0.03, 0.07), 'the trainer')).toBe('No clear difference from the trainer (-3 to 7 points).');
    expect(differenceSentence(tally(0, -0.001, 0.001), 'it')).toBe('No clear difference from it (0 to 0 points).');
    expect(differenceSentence(tally(1, 0.5, 1, 4), 'it')).toBe('');
  });

  test('causes go from the worst', () => {
    const causes = [0.1, 0.7, 0, 0.7].map((value, i) => ({ i, tally: tally(value, 0, 1) }));
    expect(ranked(causes).map(({ i }) => i)).toEqual([1, 3, 0, 2]);
  });

  test('a hopeless pilot is explained', () => {
    expect(pilotSentence(tally(0, 0, 0.06, 60), 'beginner')).toContain('tuned on the trainer');
    expect(pilotSentence(tally(0, 0, 0.06, 60), 'none')).toBe('');
    expect(pilotSentence(tally(0, 0, 0.5, 4), 'beginner')).toBe('');
    expect(pilotSentence(tally(0.4, 0.3, 0.5), 'beginner')).toBe('');
  });

  test('when nothing fell there is no ranking to read', () => {
    const [none, some, few] = [tally(0, 0, 0.02), tally(0.01, 0, 0.03), tally(0, 0, 0.5, 8)];
    expect(noCauseSentence([none, some], 'none')).toBeNull();
    expect(noCauseSentence([none, few], 'none')).toBeNull();
    expect(noCauseSentence([none, none], 'none')).toBe('No error of this size brings it down alone.');
    expect(noCauseSentence([none, none], 'beginner')).toContain('hands off');
  });
});
