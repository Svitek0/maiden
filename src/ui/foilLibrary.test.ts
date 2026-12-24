import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ALPHAS_DEG, contourOf, polarAt, REYNOLDS } from '../core/airfoils.ts';
import type { PolarRow } from '../core/foil/polar.ts';
import { pull } from '../core/foil/pull.ts';
import { degToRad } from '../core/units.ts';
import { type Compute, FoilLibrary, isSaved, LIBRARY_KEY } from './foilLibrary.ts';

const shape = contourOf('clarky');
const other = pull(shape, 'upper', 3, 8, 0.01);
const third = pull(other, 'lower', 2, 8, -0.01);
const nothing: PolarRow = ALPHAS_DEG.map(() => null);
/** Polars of the table instead of the slow computation. */
const row = (reynolds: number): PolarRow =>
  ALPHAS_DEG.map((alpha) => ({ ...polarAt('clarky', degToRad(alpha), reynolds), friction: 0, transition: [1, 1] }) as unknown as PolarRow[number]);

/** Remembers like the browser, and computes only when it is told to. */
function setup(kept = '') {
  const memory = new Map(kept ? [[LIBRARY_KEY, kept]] : []);
  const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
  const jobs: { upper: readonly number[]; stopped: boolean; finish: (count?: number) => void; findNothing: () => void; fail: (message: string) => void }[] = [];
  const compute: Compute = (contour, _critical, _first, onRow, onError) => {
    const job = {
      upper: contour.upper,
      stopped: false,
      finish: (count = REYNOLDS.length) => REYNOLDS.slice(0, count).forEach((reynolds, i) => onRow(i, row(reynolds))),
      findNothing: () => REYNOLDS.forEach((_, i) => onRow(i, nothing)),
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

test('a drawing is kept at once, but airplanes get it only when it is saved', async () => {
  const { library, jobs, kept } = setup();
  const foil = library.add('Mine', other);
  expect(setup(kept()).library.foils[0].contour).toEqual(other);
  const saving = library.save(foil);
  expect(library.isSaving(foil)).toBe(true);
  jobs[0].finish(4);
  expect(foil.rows.filter(Boolean)).toHaveLength(4);
  expect(foil.airfoil).toBeNull();
  jobs[0].finish();
  expect(await saving).toBe(true);
  expect([isSaved(foil), library.isSaving(foil), library.isBusy]).toEqual([true, false, false]);
  // After a reload everything is there and nothing has to be computed.
  const again = setup(kept());
  expect(again.library.foils[0].airfoil).toEqual(foil.airfoil);
  again.library.open(again.library.foils[0]);
  vi.runAllTimers();
  expect(again.jobs).toHaveLength(0);
});

test('polars of the drawing on the screen come by themselves, and then saving takes no time', async () => {
  const { library, jobs } = setup();
  const foil = library.add('Mine', other);
  vi.runAllTimers();
  expect(jobs).toHaveLength(0); // nobody looks at it
  library.open(foil);
  vi.runAllTimers();
  jobs[0].finish();
  expect(isSaved(foil)).toBe(false);
  expect(await library.save(foil)).toBe(true);
  expect(jobs).toHaveLength(1);
});

test('a save in the middle of the computation only waits for its end', async () => {
  const { library, jobs } = setup();
  const foil = library.add('Mine', other);
  library.open(foil);
  vi.runAllTimers();
  jobs[0].finish(6);
  const saving = library.save(foil);
  expect(jobs[0].stopped).toBe(false);
  jobs[0].finish();
  expect(await saving).toBe(true);
  expect(jobs).toHaveLength(1);
});

test('what is saved is the shape at that moment, even when the drawing goes on', async () => {
  const { library, jobs } = setup();
  const heard: [string, string][] = [];
  library.onReplace = (before, after) => heard.push([before.name, after.name]);
  const foil = library.add('Mine', shape);
  library.open(foil);
  const first = library.save(foil);
  jobs[0].finish();
  await first;
  expect(heard).toEqual([]); // nobody could have used it before
  library.reshape(foil, other);
  const second = library.save(foil);
  library.reshape(foil, third);
  expect(jobs[1].stopped).toBe(false);
  jobs[1].finish();
  expect(await second).toBe(true);
  expect(heard).toEqual([['Mine', 'Mine']]);
  expect(foil.airfoil?.upper).toEqual(other.upper);
  expect([isSaved(foil), foil.contour]).toEqual([false, third]);
  // Now it is the turn of the drawing.
  vi.runAllTimers();
  expect(jobs[2].upper).toEqual(third.upper);
  library.rename(foil, 'Better');
  expect(heard[1]).toEqual(['Mine', 'Better']);
});

test('an edit starts the polars again, and taking it back needs none', async () => {
  const { library, jobs } = setup();
  const foil = library.add('Mine', shape);
  library.open(foil);
  const saving = library.save(foil);
  jobs[0].finish();
  await saving;
  library.reshape(foil, other);
  vi.runAllTimers();
  library.reshape(foil, third);
  expect(jobs[1].stopped).toBe(true);
  library.reshape(foil, shape);
  vi.runAllTimers();
  expect(isSaved(foil)).toBe(true);
  expect(jobs).toHaveLength(2);
});

test('a drawing that cannot fly is refused, stays, and the airplane keeps the last saved version', async () => {
  const { library, jobs, kept } = setup();
  const foil = library.add('Mine', shape);
  const first = library.save(foil);
  jobs[0].finish();
  await first;
  library.reshape(foil, other);
  const second = library.save(foil);
  jobs[1].findNothing();
  expect(await second).toBe(false);
  expect(foil.problem).toContain('No steady flow');
  expect(foil.airfoil?.upper).toEqual(shape.upper);
  expect(setup(kept()).library.foils[0].contour).toEqual(other);
  expect(await library.save(foil)).toBe(false); // it does not try the same again
  expect(jobs).toHaveLength(2);
  library.reshape(foil, third);
  expect(foil.problem).toBe('');
});

test('names are never the same', () => {
  const { library } = setup();
  library.add('Clark Y', shape);
  library.add('clark y', shape);
  expect(library.foils.map(({ name }) => name)).toEqual(['clark y 3', 'Clark Y 2']);
  library.rename(library.foils[0], ' Clark Y 2 ');
  expect(library.foils[0].name).toBe('Clark Y 3');
  expect(library.freeName('Clark Y 2')).toBe('Clark Y 4');
  expect(library.freeName('NACA 2412')).toBe('NACA 2412 2');
  library.rename(library.foils[0], '');
  expect(library.foils[0].name).toBe('My airfoil');
});

test('a removed airfoil can come back', async () => {
  const { library, jobs } = setup();
  const [second, first] = [library.add('Second', shape), library.add('First', other)];
  const saving = library.save(first);
  const bringBack = library.remove(first);
  expect([await saving, jobs[0].stopped]).toEqual([false, true]);
  expect(library.foils).toEqual([second]);
  bringBack();
  expect(library.foils.map(({ name }) => name)).toEqual(['First', 'Second']);
});

test('saves go one after another, and a broken one does not stop the others', async () => {
  const { library, jobs } = setup();
  const [bad, good] = [library.add('Bad', other), library.add('Good', shape)];
  const saves = [library.save(bad), library.save(good)];
  expect(jobs).toHaveLength(1);
  jobs[0].fail('It broke');
  vi.runAllTimers();
  jobs[1].finish();
  expect(await Promise.all(saves)).toEqual([false, true]);
  expect([bad.problem, good.problem, library.isBusy]).toEqual(['It broke', '', false]);
});

test('one damaged airfoil does not take the others with it', () => {
  const { library, kept } = setup();
  library.add('Good', shape);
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
  library.open(here);
  const there = new FoilLibrary({ getItem: () => null, setItem: storage.setItem }, () => () => {});
  there.add('There', other);
  library.refresh();
  expect(library.foils.map(({ name }) => name)).toEqual(['Here', 'There']);
  expect(library.foils[0]).toBe(here);
});
