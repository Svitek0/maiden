import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ALPHAS_DEG, contourOf, polarAt, REYNOLDS } from '../core/airfoils.ts';
import type { PolarRow } from '../core/foil/polar.ts';
import { pull } from '../core/foil/pull.ts';
import { degToRad } from '../core/units.ts';
import { type Compute, FoilLibrary, isReady, LIBRARY_KEY } from './foilLibrary.ts';

const shape = contourOf('clarky');
const other = pull(shape, 'upper', 3, 8, 0.01);
/** Polars of the table instead of the slow computation. */
const row = (reynolds: number): PolarRow =>
  ALPHAS_DEG.map((alpha) => ({ ...polarAt('clarky', degToRad(alpha), reynolds), friction: 0, transition: [1, 1] }) as unknown as PolarRow[number]);

/** Remembers like the browser, and computes only when it is told to. */
function setup(kept = '') {
  const memory = new Map(kept ? [[LIBRARY_KEY, kept]] : []);
  const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
  const jobs: { stopped: boolean; finish: (count?: number) => void; fail: (message: string) => void }[] = [];
  const compute: Compute = (_contour, _critical, _first, onRow, onError) => {
    const job = {
      stopped: false,
      finish: (count = REYNOLDS.length) => REYNOLDS.slice(0, count).forEach((reynolds, i) => onRow(i, row(reynolds))),
      fail: onError,
    };
    jobs.push(job);
    return () => void (job.stopped = true);
  };
  const library = new FoilLibrary(storage, compute);
  return { library, jobs, storage, kept: () => memory.get(LIBRARY_KEY) ?? '' };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test('a new airfoil is kept at once and gets its polars in the background', () => {
  const { library, jobs, kept } = setup();
  const foil = library.add('Mine', other);
  expect(isReady(foil)).toBe(false);
  expect(setup(kept()).library.foils[0].contour).toEqual(other);
  vi.runAllTimers();
  jobs[0].finish(4);
  expect(foil.rows.filter(Boolean)).toHaveLength(4);
  jobs[0].finish();
  expect(isReady(foil)).toBe(true);
  // After a reload everything is there and nothing has to be computed.
  const again = setup(kept());
  expect(again.library.foils[0].airfoil).toEqual(foil.airfoil);
  vi.runAllTimers();
  expect(again.jobs).toHaveLength(0);
});

test('work that was not finished goes on after a reload', () => {
  const { library, kept } = setup();
  library.add('Mine', other);
  const { library: later, jobs } = setup(kept());
  vi.runAllTimers();
  jobs[0].finish();
  expect(isReady(later.foils[0])).toBe(true);
});

test('a change during the computation starts it again, and airplanes hear only about the finished one', () => {
  const { library, jobs } = setup();
  const heard: [string, string][] = [];
  library.onReplace = (before, after) => heard.push([before.name, after.name]);
  const foil = library.add('Mine', shape);
  vi.runAllTimers();
  jobs[0].finish();
  expect(heard).toEqual([]); // nobody could have used it before
  library.reshape(foil, other);
  vi.runAllTimers();
  library.reshape(foil, pull(other, 'lower', 2, 8, -0.01));
  expect(jobs[1].stopped).toBe(true);
  expect(foil.airfoil?.upper).toEqual(shape.upper); // the old one can still fly
  vi.runAllTimers();
  jobs[2].finish();
  expect(heard).toEqual([['Mine', 'Mine']]);
  library.rename(foil, 'Better');
  expect(heard[1]).toEqual(['Mine', 'Better']);
});

test('taking a change back needs no new polars', () => {
  const { library, jobs } = setup();
  const foil = library.add('Mine', shape);
  vi.runAllTimers();
  jobs[0].finish();
  library.reshape(foil, other);
  library.reshape(foil, shape);
  vi.runAllTimers();
  expect(isReady(foil)).toBe(true);
  expect(jobs).toHaveLength(1);
});

test('names are never the same', () => {
  const { library } = setup();
  library.add('Clark Y', shape);
  library.add('clark y', shape);
  expect(library.foils.map(({ name }) => name)).toEqual(['clark y 3', 'Clark Y 2']);
  library.rename(library.foils[0], ' Clark Y 2 ');
  expect(library.foils[0].name).toBe('Clark Y 2 2');
  library.rename(library.foils[0], '');
  expect(library.foils[0].name).toBe('My airfoil');
});

test('a removed airfoil can come back', () => {
  const { library, jobs } = setup();
  const [second, first] = [library.add('Second', shape), library.add('First', other)];
  const bringBack = library.remove(first);
  expect(library.foils).toEqual([second]);
  bringBack();
  expect(library.foils.map(({ name }) => name)).toEqual(['First', 'Second']);
  vi.runAllTimers();
  jobs[0].finish();
  jobs[1].finish(); // the other one waited for its turn
  expect(library.foils.every(isReady)).toBe(true);
});

test('says why there are no polars and goes on with the next airfoil', () => {
  const { library, jobs } = setup();
  library.add('Good', shape);
  library.add('Bad', other);
  vi.runAllTimers();
  jobs[0].fail('It broke');
  jobs[1].finish();
  expect(library.foils.map(({ name, problem }) => [name, problem])).toEqual([['Bad', 'It broke'], ['Good', '']]);
  expect(library.isBusy).toBe(false);
});

test('one damaged airfoil does not take the others with it', () => {
  const { library, jobs, kept } = setup();
  library.add('Good', shape);
  vi.runAllTimers();
  jobs[0].finish();
  const file = JSON.parse(kept());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const broken = JSON.stringify({ ...file, airfoils: [{ name: 'Bad', upper: [1] }, ...file.airfoils] });
  expect(setup(broken).library.foils.map(({ name }) => name)).toEqual(['Good']);
  expect(setup('nonsense').library.foils).toEqual([]);
});

test('knows that the browser is full', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const library = new FoilLibrary({ getItem: () => null, setItem: () => { throw new Error('Full'); } }, () => () => {});
  library.add('Mine', shape);
  expect(library.isKept).toBe(false);
  expect(library.foils).toHaveLength(1);
});

test('takes airfoils from another tab and does not lose its own', () => {
  const { library, storage } = setup();
  const here = library.add('Here', shape);
  const there = new FoilLibrary({ getItem: () => null, setItem: storage.setItem }, () => () => {});
  there.add('There', other);
  library.refresh();
  expect(library.foils.map(({ name }) => name)).toEqual(['Here', 'There']);
  expect(library.foils[0]).toBe(here);
});
